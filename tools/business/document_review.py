"""Layout evidence and whole-invoice money checks. Arithmetic never rewrites OCR."""
from decimal import Decimal,InvalidOperation,localcontext
import re
import unicodedata

KINDS=('subtotal','tax','shipping','grandTotal')
LABELS={'subtotal':('공급가액합계','공급가액총계','공급가액계','공급가액합','공급가액','subtotal','nettotal'),
        'tax':('별도세금합계','세금합계','부가세합계','부가세','세액합계','tax total','taxtotal'),
        'shipping':('배송비','운송비','shipping'),
        'grandTotal':('총청구합계','최종청구액','총청구금액','청구합계','총합계','총결제금액','결제금액','grandtotal','amountdue')}

def compact(value):return re.sub(r'\s+','',str(value)).casefold()
def normalize_currency(value):
    """Normalize notation, never convert a foreign currency or infer from an amount."""
    token=compact(unicodedata.normalize('NFKC',str(value)))
    aliases={'krw','원','원화','₩','대한민국원','한국원','southkoreanwon','koreanwon','won'}
    parts=[part for part in re.split(r'[()/,]',token) if part]
    if parts and all(part in aliases for part in parts):return 'KRW'
    if token in {'','unknown','미상','미확인','n/a','none','null'}:return ''
    return token.upper()


def kind_of(text):
    value=compact(text)
    for kind in ('grandTotal','subtotal','tax','shipping'):
        for label in LABELS[kind]:
            if value.startswith(compact(label)):return kind,label
    return None,None

def amount(value,signed=False):
    value=str(value).strip()
    pattern=r'-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?' if signed else r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?'
    if not re.fullmatch(pattern,value):return None
    try:
        result=Decimal(value.replace(',',''))
        return result if result.is_finite() and abs(result)<=10**12 else None
    except InvalidOperation:return None

def money_text(text):
    value=compact(text).replace('₩','').replace('krw','')
    if value.endswith('원'):value=value[:-1]
    return amount(value)

def receipt_rows(lines,supplier=''):
    """Adjacent product-name/detail lines, with explicit quantity unit and labels."""
    from document_extract import numeric
    number=r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?'
    pattern=re.compile(r'\s*('+number+r')\s*(포\s*장|pack|kg|g|ml|l|개)\s+단\s*가\s*[:：]?\s*('+number+r')\s*(?:원)?\s+(?:(?:별\s*도\s*)?세\s*금\s*[:：]?\s*('+number+r')?\s*(?:원)?\s*)?합\s*계\s*[:：]?\s*('+number+r')\s*(?:원)?\s*',re.I)
    result=[]
    for before,line in zip(lines,lines[1:]):
        name=before['text'].strip();match=pattern.fullmatch(line['text'])
        if not match or not re.match(r'[가-힣A-Za-z]',name) or len(name)>200 or kind_of(name)[0]:continue
        if re.search(r'[:：\t]|공\s*급\s*업|수\s*량|단\s*가|사업자|담당자|명세서|영수증',name) or compact(name) in ('품목','품목명','상품명','상품'):continue
        unit=compact(match[2]);row=dict(supplier=supplier,item=name,sku='',qty=numeric(match[1]),quantityUnit='pack' if unit in ('포장','pack') else unit,unitPrice=numeric(match[3]),tax=numeric(match[4] or ''),total=numeric(match[5]),line=line['number'])
        line['receiptItem']={'line':before['number'],'text':before['text']}
        result.append(row)
    return result


def scoped_supplier(lines):
    """Use explicit labels or the aligned name under two distinct party headers."""
    suppliers={}
    for line in lines:
        match=re.fullmatch(r'\s*공\s*급\s*업\s*체(?:\s*명)?\s*[:：]\s*(.{1,200}?)\s*',line['text'])
        if match and not re.search(r'공급받는|수신|담당|사업자|연락',match[1]):suppliers[compact(match[1])]=match[1]
    if suppliers:return next(iter(suppliers.values())) if len(suppliers)==1 else ''
    for head,next_line in zip(lines,lines[1:]):
        words=head.get('words',[]);spans={}
        for index in range(len(words)):
            for size in range(1,7):
                group=words[index:index+size]
                if len(group)!=size:continue
                label=compact(''.join(w['text'] for w in group))
                if label in ('공급업체명','공급받는업체'):spans[label]=group
        if len(spans)!=2:continue
        vendor=spans['공급업체명'];buyer=spans['공급받는업체'];left=min(w['box'][0] for w in vendor);right=max(w['box'][0]+w['box'][2] for w in vendor);other=min(w['box'][0] for w in buyer)
        if right>=other:continue
        height=max(w['box'][3] for w in words);bottom=max(w['box'][1]+w['box'][3] for w in words);boundary=(right+other)/2
        selected=[w for w in next_line.get('words',[]) if left-height<=w['box'][0] and w['box'][0]+w['box'][2]<=boundary and bottom<=w['box'][1]<=bottom+height*3]
        value=' '.join(w['text'] for w in selected)
        if value and len(value)<=200 and not re.search(r'[:：\d]|사업자|연락|수량|단가',value):suppliers[compact(value)]=value
    return next(iter(suppliers.values())) if len(suppliers)==1 else ''


def local_rows(metadata):
    """Parse each page/attachment separately; combine distinct row evidence only."""
    from collections import OrderedDict
    from document_extract import structured_rows
    lines=metadata.get('lines',[])
    if not lines:return structured_rows(metadata.get('source',''))
    pages=OrderedDict();result=[];regions=[]
    for line in lines:pages.setdefault((line.get('attachment',''),line.get('page',1)),[]).append(line)
    for page in pages.values():
        source='\n'.join(line['text'] for line in page);rows=structured_rows(source)
        for row in rows:row['line']=page[int(row['line'])-1]['number']
        if not rows:
            fragment={'lines':page};rows=layout_rows(fragment);regions+=fragment.get('tableRegions',[])
        supplier=scoped_supplier(page)
        for row in rows:
            if not row.get('supplier'):row['supplier']=supplier
        used={int(row['line']) for row in rows}
        rows += [row for row in receipt_rows(page,supplier) if int(row['line']) not in used]
        result+=sorted(rows,key=lambda row:int(row['line']))
    metadata['tableRegions']=regions
    return result[:200]

def declared_totals(source,lines=None):
    """Read only explicit labelled summary lines; malformed grouping stays unknown."""
    result=[];explicit_krw=bool(re.search(r'(?:금액\s*단위|통화)\s*[:：]?\s*(?:원|KRW)',source,re.I))
    for number,text in enumerate(source.splitlines(),1):
        kind,label=kind_of(text)
        uncertain=False
        if not kind:
            suspected=re.match(r'^.{0,2}청구합계',compact(text))
            if not suspected:continue
            kind,label,uncertain='grandTotal',suspected[0],True
        value=compact(text)[len(compact(label)):].lstrip(':：=')
        # Headers such as 공급가액 세금 합계 are not declared amounts.
        if not re.search(r'\d',value):continue
        parsed=money_text(value) if not uncertain else None
        meta=lines[number-1] if lines and number<=len(lines) else {}
        result.append({'kind':kind,'amount':str(parsed) if parsed is not None else '', 'currency':'KRW' if explicit_krw or re.search(r'원|₩|KRW',text,re.I) else '',
                       'evidence':text,'line':number,'page':meta.get('page',1),'origin':'OCR' if meta.get('box') else 'TEXT','ambiguous':parsed is None,'corrections':meta.get('currencyCorrections',[])})
        result[-1]['attachment']=meta.get('attachment','')
    return result

def clean_review(value):
    if value is None:return {}
    if not isinstance(value,dict) or any(k not in (*KINDS,'currency','adjustment','reason') for k in value):raise ValueError('문서 금액 확인 형식을 확인하세요.')
    result={}
    for key,text in value.items():
        if not isinstance(text,str) or len(text)>500:raise ValueError('문서 금액 확인 값이 너무 길거나 형식이 다릅니다.')
        if text.strip():result[key]=text.strip()
    return result

def assess(rows,source,metadata=None,review=None):
    metadata=metadata or {};review=clean_review(review);ocr=declared_totals(source,metadata.get('lines'));visual=metadata.get('vision',{}).get('totals',[])
    candidates={kind:[] for kind in KINDS}
    for value in [*ocr,*[{**r,'origin':'GEMINI_VISION'} for r in visual]]:
        if value.get('origin')=='GEMINI_VISION':
            tokens=re.findall(r'(?<![\d,.])\d[\d,.]*(?![\d,.])',value['evidence'])
            literal={amount(token) for token in tokens if amount(token) is not None}
            if amount(value['amount']) not in literal:value={**value,'ambiguous':True}
        value={**value,'currencyRaw':value.get('currency',''),'currency':normalize_currency(value.get('currency',''))}
        candidates[value['kind']].append(value)
    declared={};issues=[];warnings=[];notes=[];changes=[];currency=normalize_currency(review.get('currency',''))
    final_scopes={(value.get('attachment',''),value.get('page',1)) for value in [*ocr,*visual] if value.get('kind')=='grandTotal'}
    if len(final_scopes)>1:issues.append('최종 청구 합계가 여러 페이지·첨부에 반복됩니다. 서로 다른 명세서가 섞였는지 확인하고 문서별로 나누어 접수하세요.')
    if currency and currency!='KRW':issues.append('현재 검수 금액은 KRW만 지원합니다. 통화를 확인하세요.')
    for kind,values in candidates.items():
        valid={str(amount(v['amount'])) for v in values if amount(v['amount']) is not None}
        bad=any(v.get('ambiguous') or not v.get('amount') for v in values)
        explicit_currencies={v['currency'] for v in values if v.get('currency')}
        unsupported=explicit_currencies-{'KRW'}
        if unsupported:
            codes=sorted(code for code in unsupported if re.fullmatch(r'[A-Z]{3}',code))
            if codes:issues.append('문서에 KRW 이외 통화가 있습니다 ('+', '.join(codes)+'). 원본 통화를 확인하세요.')
            if unsupported-set(codes):issues.append('문서 통화 표기를 확인하지 못했습니다 ('+', '.join(sorted(unsupported-set(codes)))+'). 원본 통화를 확인하세요.')
        if len(valid)==1 and not bad:declared[kind]=next(iter(valid))
        elif len(valid)==1 and any(v.get('origin')=='GEMINI_VISION' and not v.get('ambiguous') and amount(v.get('amount','')) is not None for v in values):
            declared[kind]=next(iter(valid));warnings.append(kind+' · 원본 AI 판독값입니다. 로컬 OCR 집계는 확인되지 않아 원본과 직접 대조하세요.')
        elif values:issues.append(kind+' · 집계 금액의 판독이 불분명하거나 판독 결과가 다릅니다.')
        if kind in review:
            parsed=amount(review[kind])
            if parsed is None:issues.append(kind+' · 문서 확인 금액 형식을 확인하세요.');continue
            if declared.get(kind)!=str(parsed):changes.append(kind)
            declared[kind]=str(parsed)
            issues=[message for message in issues if not message.startswith(kind+' · 집계')]
        if values and not explicit_currencies and currency!='KRW':issues.append(kind+' · 원본 통화(KRW)를 확인하세요.')
    if changes and not review.get('reason'):issues.append('문서 집계 금액을 직접 확인·수정한 사유를 입력하세요.')
    if review.get('adjustment') and not review.get('reason'):issues.append('기타 조정액의 원본 근거를 입력하세요.')
    net=tax=total=Decimal(0);ready=bool(rows)
    with localcontext() as context:
        context.prec=64
        for row in rows:
            values=[amount(row.get(k,'')) for k in ('qty','unitPrice','tax','total')]
            if any(value is None for value in values):ready=False;continue
            q,p,t,s=values;net+=q*p;tax+=t;total+=s
        adjustment=amount(review.get('adjustment','0'),signed=True)
        if adjustment is None:issues.append('기타 조정액 형식을 확인하세요.');adjustment=Decimal(0)
        calculated={'subtotal':net,'tax':tax,'shipping':Decimal(declared.get('shipping','0')),'grandTotal':total+Decimal(declared.get('shipping','0'))+adjustment}
        for kind,value in declared.items():
            if kind!='shipping' and ready and amount(value)!=calculated[kind]:issues.append(kind+' · 원본 집계 '+value+' / 품목 계산 '+str(calculated[kind])+' 불일치')
    has=any(candidates.values()) or any(k in review for k in (*KINDS,'adjustment'))
    if has and not ready:issues.append('품목의 수량·단가·세금·합계를 먼저 확인하세요.')
    if not has:notes.append('문서에 인식 가능한 집계 금액이 없습니다. 품목과 원본 누락을 직접 확인하세요.')
    if review:notes.append('직접 확인한 문서 금액·근거를 승인 버전에 보관합니다.')
    return {'state':'REVIEW' if issues else 'PARTIAL' if warnings else 'MATCH' if has and ready and any(k in declared for k in ('subtotal','tax','grandTotal')) else 'PARTIAL' if has else 'NOT_PRINTED', 'declared':declared,'calculated':{k:str(v) if (ready and (k!='shipping' or k in declared)) else '' for k,v in calculated.items()},
            'warnings':list(dict.fromkeys(warnings)),'issues':list(dict.fromkeys(issues)),'notes':notes,'candidates':candidates,'review':review,'hasTotals':has}

def layout_rows(metadata):
    """Conservative column assignment using OCR word coordinates and explicit headers.

    This is geometric evidence, not a learned table-structure model. Never infer tax,
    quantity units or supplier from prices. Wrapped/merged/unclear tables abstain.
    """
    aliases={'번호':'index','품목':'item','품목명':'item','상품명':'item','규격':'spec','수량':'qty','단가':'unitPrice','포장단가':'unitPrice','공급가액':'net','세금':'tax','별도세금':'tax','합계':'total','sku':'sku','거래처':'supplier'}
    headers={};result=[];layout=[]
    for line in metadata.get('lines',[]):
        page=(line.get('attachment',''),line.get('page',1));words=line.get('words',[]);text=line['text']
        if kind_of(text)[0]:headers.pop(page,None);continue
        cells=[]
        for index in range(len(words)):
            for size in range(1,5):
                group=words[index:index+size]
                if len(group)!=size:continue
                key=aliases.get(compact(''.join(w['text'] for w in group)))
                if key:cells.append((index,size,key,group[0]['box'][0],max(w['box'][0]+w['box'][2] for w in group)))
        keys={c[2] for c in cells}
        if {'item','qty','unitPrice','total'}<=keys:
            chosen=[];occupied=set()
            for entry in sorted(cells,key=lambda c:(-c[1],c[0])):
                if entry[2] not in {c[2] for c in chosen} and not occupied.intersection(range(entry[0],entry[0]+entry[1])):chosen.append(entry);occupied.update(range(entry[0],entry[0]+entry[1]))
            headers[page]=(sorted(chosen,key=lambda c:c[3]),line.get('gridEdges',[]));continue
        header=headers.get(page)
        if not header or not words:continue
        header,grid=header
        centers=[(h[3]+h[4])/2 for h in header];boundaries=[(a+b)/2 for a,b in zip(centers,centers[1:])]
        if grid:
            columns={sum(center>edge for edge in grid[1:-1]):head for center,head in zip(centers,header)}
            header=[columns.get(i,(-1,0,'unknown'+str(i),grid[i],grid[i+1])) for i in range(len(grid)-1)];boundaries=grid[1:-1]
        buckets=[[] for _ in header]
        for word in words:
            if grid and word['text'].strip() in (':','：','|','¦','.') and min(abs(word['box'][0]-edge) for edge in grid)<=max(8,word['box'][3]):continue
            center=word['box'][0]+word['box'][2]/2;column=sum(center>boundary for boundary in boundaries);buckets[column].append(word)
        row={};evidence=[]
        for head,bucket in zip(header,buckets):
            value=' '.join(w['text'] for w in bucket).strip();row[head[2]]=value
            if bucket:evidence.append({'field':head[2],'text':value,'box':[min(w['box'][0] for w in bucket),min(w['box'][1] for w in bucket),max(w['box'][0]+w['box'][2] for w in bucket),max(w['box'][1]+w['box'][3] for w in bucket)]})
        if not row.get('item') or not any(c.isdigit() for c in row.get('qty','')):continue
        quantity=re.fullmatch(r'(\d+(?:\.\d+)?)\s*(포\s*장|pack|kg|g|ml|l|개)?',row.get('qty',''),re.I)
        if not quantity:continue
        from document_extract import numeric
        row['qty']=quantity[1];unit=compact(quantity[2] or '');row['quantityUnit']='pack' if unit in ('포장','pack') else unit
        for key in ('unitPrice','tax','total'):row[key]=numeric(row.get(key,''))
        if amount(row['unitPrice']) is None or amount(row['total']) is None:continue
        row.update(line=line['number']);row.setdefault('sku','');row.setdefault('supplier','')
        result.append(row);layout.append({'line':line['number'],'page':line.get('page',1),'cells':evidence})
    metadata['tableRegions']=layout
    return result[:200]
