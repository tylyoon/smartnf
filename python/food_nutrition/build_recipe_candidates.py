"""Offline review candidates only. No nutrient calculation or code assignment."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[2]
NUMBER = r'(?:\d+\s+\d+/\d+|\d+[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?(?:/\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞])'
UNIT = r'(?:kg|mg|g|ml|mL|㎖|㎏|㎎|ℓ|L|l|큰술|작은술|컵|개|장|쪽|모|마리|줄기|꼬집|봉|대|알|뿌리|Ts|ts|Tbsp|tbsp|tsp)'
QUANTITY = re.compile(r'(?<![A-Za-z0-9./])(' + NUMBER + r'(?:\s*[~～–-]\s*' + NUMBER + r')?)\s*(' + UNIT + r')(?![A-Za-z])')
HEADERS = {'재료', '고명', '양념', '양념장', '소스', '육수', '파스타소스', '조림양념'}
ALIASES = {'계란': '달걀', '쇠고기': '소고기', '올리브오일': '올리브유',
           '새송이버섯': '큰느타리버섯(새송이버섯)', '브로컬리': '브로콜리'}
# Explicit observed catalog tokens only. Never a generic substring search.
DETAIL_RULES = {
    '단호박': ('호박', '단호박'), '닭가슴살': ('닭고기', '가슴살'),
    '닭고기가슴살': ('닭고기', '가슴살'), '애호박': ('호박', '애호박'), '방울토마토': ('토마토', '방울토마토'),
    '대파': ('파', '대파'), '쪽파': ('파', '쪽파'),
    '홍고추': ('고추', '빨간색'), '청양고추': ('고추', '청양고추'),
    '생크림': ('크림', '생크림'), '흰후추': ('후추', '흰색'),
    '후춧가루': ('후추', '가루'),
}
MATCH_RULE_VERSION = '2026-10-23.2'

def norm(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value)).casefold()

def segments(text):
    # Delimit on observed structural markers without rewriting source text.
    cuts = {0, len(text)}
    separators = []
    for m in re.finditer(r'<br\s*/?>|\[소스소개\]', text, re.I):
        cuts.update([m.start(), m.end()])
        if m.group().lower().startswith('<br'): separators.append((m.start(),m.end()))
    depth = 0
    for i, char in enumerate(text):
        if char in '(（[': depth += 1
        elif char in ')）]': depth = max(0, depth - 1)
        is_dash = (char == '-' and i > 0 and i+1 < len(text)
                   and text[i-1].isspace() and text[i+1].isspace()
                   and not re.search(r'\d\s*$', text[:i]))
        if depth == 0 and (char in ',，\n;●•' or is_dash):
            cuts.update([i,i+1]);separators.append((i,i+1))
    ordered=sorted(cuts)
    for start,end in zip(ordered,ordered[1:]):
        if (start,end) in separators:continue
        if text[start:end].strip():yield start,end,text[start:end]

def parse_segment(raw):
    cleaned = re.sub(r'^\s*[·●•\-]*\s*(?:\[\s*\d+인분\s*\])?', '', raw).strip()
    if cleaned == '[소스소개]':
        return {'kind':'heading','header':cleaned,'name_candidate':'','quantities':[], 'review_reasons':['HEADING_REVIEW']}
    header = None
    colon_unresolved = False
    if ':' in cleaned or '：' in cleaned:
        prefix, tail = re.split('[:：]', cleaned, maxsplit=1)
        if not QUANTITY.search(prefix) and not re.search(r'\d|<|>',prefix):
            header, cleaned = prefix, tail.strip()
        else:
            colon_unresolved = True
    else:
        for word in sorted(HEADERS, key=len, reverse=True):
            if cleaned.startswith(word + ' '):
                header, cleaned = word, cleaned[len(word):].strip()
                break
    if cleaned in HEADERS or not cleaned:
        return {'kind': 'heading', 'header': header or cleaned, 'name_candidate': '', 'quantities': [], 'review_reasons': ['HEADING_REVIEW']}
    quantities = [{'raw': m.group(), 'value_raw': m.group(1), 'unit_raw': m.group(2),
                   'kind': 'mass' if m.group(2) in {'g','kg','mg','㎏','㎎'} else 'volume' if m.group(2) in {'ml','mL','㎖','ℓ','L','l'} else 'count_or_household'} for m in QUANTITY.finditer(cleaned)]
    first = QUANTITY.search(cleaned)
    descriptors = []
    def collect_descriptor(m):
        inside = QUANTITY.sub('', m.group(1))
        inside = re.sub(r'각|씩|약간|적당량', '', inside).strip(' ,，')
        if inside and not re.fullmatch(r'[\d\s./~～–-]+', inside):
            descriptors.append(inside)
        return ' '
    name_text = re.sub(r'[（(]([^()（）]*)[)）]', collect_descriptor, cleaned)
    name_first = QUANTITY.search(name_text)
    name = (name_text[:name_first.start()] if name_first else name_text).strip(' ,，')
    suffix_preparation = None
    if name.endswith('다진것'):
        name=name[:-3].strip();suffix_preparation='다진것'
    dried_suffix = name.endswith('마른것')
    if dried_suffix:
        name=name[:-3].strip();descriptors.append('마른것')
    name = re.sub(r'\s*(?:약간|적당량|기호에.*)$', '', name).strip()
    prep_match = re.match(r'^(다진\s*|채\s*썬\s*|얇게\s*썬\s*)', name)
    preparation = prep_match.group().strip() if prep_match else suffix_preparation
    if prep_match: name = name[prep_match.end():].strip()
    known_parts = {'가슴살','안심','등심','우둔살','삼겹살','부채살','껍질'}
    known_states = {'생것','삶은것','데친것','구운것','말린것','훈제','훈제오리','냉동'}
    parts = [v for v in known_parts if any(v in d for d in descriptors)]
    states = [v for v in known_states if any(v in d for d in descriptors) or v in name]
    if dried_suffix:states.append('말린것')
    parts.sort(); states=sorted(set(states))
    reasons = ['CODE_AND_INGREDIENT_IDENTITY_REVIEW', 'SEGMENT_COMPLETENESS_REVIEW']
    if colon_unresolved: reasons.append('COMPOSITE_OR_UNPARSED_COLON')
    if re.search(r'<[^>]*>',cleaned):reasons.append('UNPARSED_MARKUP')
    if cleaned.count('(')!=cleaned.count(')') or cleaned.count('（')!=cleaned.count('）'):reasons.append('UNBALANCED_PARENTHESES')
    if not quantities: reasons.append('NO_EXPLICIT_QUANTITY')
    if re.search(r'약간|적당|기호|각|씩|[~～]|\d\s*[-–]\s*\d', cleaned): reasons.append('AMBIGUOUS_OR_SHARED_QUANTITY')
    if any(q['kind'] == 'count_or_household' for q in quantities): reasons.append('NO_HOUSEHOLD_TO_GRAM_CONVERSION')
    if len(quantities) > 1: reasons.append('MULTIPLE_QUANTITIES_REVIEW')
    # Never treat a numeric suffix of B12 or a mixed fraction as a clean amount.
    if first and first.start() and (cleaned[first.start()-1].isascii() and cleaned[first.start()-1].isalnum()): reasons.append('QUANTITY_BOUNDARY_REVIEW')
    if first and re.search(r'\d\s+[¼½¾⅓⅔⅛⅜⅝⅞]|\d[¼½¾⅓⅔⅛⅜⅝⅞]', cleaned): reasons.append('MIXED_FRACTION_REVIEW')
    return {'kind': 'ingredient_candidate', 'header': header, 'name_candidate': name,
            'quantities': quantities, 'review_reasons': reasons,
            'descriptor_candidates': descriptors, 'part_candidates': parts,
            'state_candidates': states, 'preparation_candidate': preparation}

def index_catalog(rows):
    index = defaultdict(list)
    for row in rows:
        for key in {norm(row['name']), norm(row['name'].split(',')[0])}:
            index[key].append({'source_code': row['source_code'], 'name': row['name'], 'group': row.get('group'), 'basis_raw': row.get('basis_raw')})
    for alias, (primary, required) in DETAIL_RULES.items():
        for row in rows:
            tokens = [norm(t.strip()) for t in row['name'].split(',')]
            if tokens[0] == norm(primary) and norm(required) in tokens[1:]:
                index['detail:' + norm(alias)].append({'source_code':row['source_code'],
                    'name':row['name'], 'group':row.get('group'), 'basis_raw':row.get('basis_raw')})
    return index

def match(name, index, details=None):
    queries = [(name, 'EXACT_NAME_OR_PRIMARY_FOOD_TOKEN')]
    if name in ALIASES: queries.append((ALIASES[name], 'EXPLICIT_ALIAS_CANDIDATE'))
    if name in DETAIL_RULES: queries.append(('detail:' + name, 'EXPLICIT_CATALOG_DETAIL_TOKEN_CANDIDATE'))
    prep = re.sub(r'^(다진\s*|채\s*썬\s*|얇게\s*썬\s*)', '', name)
    if prep != name: queries.append((prep, 'PREPARATION_PREFIX_REMOVED_CANDIDATE'))
    found = {}
    for query, reason in queries:
        for row in index.get(norm(query), []):
            found.setdefault(row['source_code'], dict(row, match_reason=reason))
    details = details or {}
    qualifiers = details.get('part_candidates', []) + details.get('state_candidates', [])
    before = len(found)
    if qualifiers:
        found = {code: row for code,row in found.items() if all(norm(q) in norm(row['name']) for q in qualifiers)}
    blocked_reasons = {'COMPOSITE_OR_UNPARSED_COLON','UNBALANCED_PARENTHESES','UNPARSED_MARKUP'} & set(details.get('review_reasons',[]))
    if blocked_reasons: found={}
    all_rows = sorted(found.values(), key=lambda r:r['source_code'])
    return {'status': 'REVIEW_REQUIRED' if all_rows else 'NO_EXACT_CANDIDATE', 'total': len(all_rows), 'truncated': len(all_rows)>10, 'candidates': all_rows[:10], 'confirmed_code': None, 'qualifiers_applied': qualifiers, 'before_qualifier_filter': before, 'descriptor_review_required': bool(details.get('descriptor_candidates')), 'match_rule_version':MATCH_RULE_VERSION, 'blocked_reasons':sorted(blocked_reasons)}

def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def build(recipes_path, summary_path, catalog_path, out_root):
    recipes = json.loads(recipes_path.read_text(encoding='utf-8'))
    source_summary = json.loads(summary_path.read_text(encoding='utf-8'))
    if not source_summary.get('run_complete') or not source_summary.get('catalog_complete'):
        raise ValueError('FULL_COLLECTION_REQUIRED')
    if len(recipes) != source_summary.get('collected') or len({r['recipe_id'] for r in recipes}) != len(recipes):
        raise ValueError('RECIPE_COUNT_OR_ID_MISMATCH')
    catalog = [json.loads(line) for line in catalog_path.read_text(encoding='utf-8').splitlines() if line.strip()]
    if not catalog or len({r['source_code'] for r in catalog}) != len(catalog): raise ValueError('CATALOG_INVALID')
    index = index_catalog(catalog)
    output = out_root / ('recipe_candidates_' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S_%fZ'))
    output.mkdir(parents=True, exist_ok=False)
    counts = Counter()
    with (output/'ingredient_candidates.jsonl').open('w', encoding='utf-8') as handle:
        for recipe in recipes:
            text = recipe.get('ingredients_raw') or ''
            if not text.strip(): counts['recipes_missing_ingredients'] += 1
            for start, end, raw in segments(text):
                parsed = parse_segment(raw)
                row = {'recipe_id': recipe['recipe_id'], 'recipe_name': recipe['name'], 'source_span': [start,end], 'raw': raw, **parsed}
                row['food_code_matching'] = match(parsed['name_candidate'], index, parsed) if parsed['kind']=='ingredient_candidate' else None
                row['approved_for_calculation'] = False
                counts[parsed['kind']] += 1
                if row['food_code_matching'] and row['food_code_matching']['total']: counts['segments_with_code_candidates'] += 1
                for q in parsed['quantities']: counts['quantity_mentions_'+q['kind']] += 1
                handle.write(json.dumps(row, ensure_ascii=False)+'\n')
    audit = {'schema_version':'0.2', 'match_rule_version':MATCH_RULE_VERSION, 'recipes':len(recipes), 'catalog_rows':len(catalog), 'counts':dict(counts),
             'input_sha256':{'recipes':digest(recipes_path),'summary':digest(summary_path),'catalog':digest(catalog_path)},
             'confirmed_codes':0, 'nutritional_calculation_enabled':False, 'clinical_rules_enabled':False,
             'limitations':['Quantities and names are review candidates, not confirmed ingredient records.', 'Only exact name/token and explicit aliases are searched; no fuzzy auto-matching.', 'All variants retained in candidate counts; displayed candidates limited to 10.', 'Original recipe serving/nutrition basis remains unverified.']}
    (output/'summary.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
    return output, audit

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--recipe-run',required=True)
    parser.add_argument('--nutrition-run',required=True)
    parser.add_argument('--with-review',action='store_true',help='후보 생성 후 검토표도 생성')
    args=parser.parse_args()
    if any(Path(v).name != v or v in {'.','..'} for v in [args.recipe_run,args.nutrition_run]): parser.error('실행 폴더명만 입력하세요.')
    base=ROOT/'python/food_nutrition/data'
    try:
        output,audit=build(base/'raw/recipes'/args.recipe_run/'recipes.json',base/'raw/recipes'/args.recipe_run/'summary.json',base/'inspected'/args.nutrition_run/'rda_10_4.jsonl',base/'inspected')
    except (ValueError,OSError,KeyError,TypeError) as error:
        print('입력 확인 필요:',type(error).__name__)
        raise SystemExit(1)
    print(f"레시피 {audit['recipes']} / 식재료 기준 {audit['catalog_rows']}")
    print(json.dumps(audit['counts'],ensure_ascii=False))
    print('결과 폴더:',output)
    print('원본 유지 / 네트워크·API·DB 사용 없음 / 코드 자동 확정·영양 계산 없음')
    if args.with_review:
        from build_ingredient_review import build as build_review
        review_output,review_audit=build_review(output,base/'inspected')
        print('검토 묶음:',review_audit['review_groups'])
        print(json.dumps(review_audit['group_counts'],ensure_ascii=False))
        print('검토표 폴더:',review_output)

if __name__=='__main__': main()
