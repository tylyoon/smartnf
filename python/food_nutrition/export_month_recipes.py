"""Export the existing collected recipe JSON without API calls or nutrient inference."""
import argparse
import json
from pathlib import Path


def export(source, target):
    raw = json.loads(Path(source).read_text(encoding='utf-8'))
    if not isinstance(raw, list) or not raw:
        raise ValueError('레시피 배열 원본이 필요합니다.')
    rows = []
    ids = set()
    fields = ['recipe_id', 'name', 'ingredients_raw', 'cooking_method', 'category', 'steps']
    for row in raw:
        if not isinstance(row, dict) or not isinstance(row.get('recipe_id'), str) or not row.get('name'):
            raise ValueError('레시피 ID/이름을 확인하세요.')
        if row['recipe_id'] in ids:
            raise ValueError('중복 레시피 ID')
        ids.add(row['recipe_id'])
        if not isinstance(row.get('ingredients_raw'), str) or not row['ingredients_raw'].strip():
            continue
        rows.append({key: row.get(key) for key in fields})
    out = Path(target)
    out.parent.mkdir(parents=True, exist_ok=True)
    data = {'version': 1, 'source': '사용자가 수집한 식품안전나라 레시피 API 원본', 'count': len(rows), 'recipes': rows}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return len(rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--recipe-file', required=True)
    parser.add_argument('--output', default='src/main/resources/static/js/data/meal-recipes/catalog.json')
    args = parser.parse_args()
    print('월간 추천 레시피 내보내기:', export(args.recipe_file, args.output), '건 / 원본 유지·API 호출 없음')
