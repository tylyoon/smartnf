"""Bounded image-based recovery; keep primary OCR and never calculate printed values."""
import csv
from collections import Counter
import io
import math
from pathlib import Path
import re
import tempfile
import time

import document_extract as extract


def runs(values):
    result=[]
    for value in values:
        if result and value-result[-1][-1]<=2:result[-1].append(value)
        else:result.append([value])
    return result


def ruled_region(image):
    """Find crossing physical rules after at most 21 small rotations, not a template."""
    from PIL import Image,ImageOps
    small=ImageOps.autocontrast(image.convert('L'));small.thumbnail((1200,1200))
    mask=small.point(lambda value:0 if value<170 else 255)
    best=None
    for step in range(-10,11):
        angle=step*.2;rotated=mask.rotate(angle,resample=Image.Resampling.NEAREST,fillcolor=255)
        horizontal=runs([i for i,value in enumerate(rotated.resize((1,rotated.height),Image.Resampling.BOX).get_flattened_data()) if value<170])
        if not 4<=len(horizontal)<=50 or any(len(line)>8 for line in horizontal):continue
        top,bottom=horizontal[0][0],horizontal[-1][-1]+1
        vertical=runs([i for i,value in enumerate(rotated.crop((0,top,rotated.width,bottom)).resize((rotated.width,1),Image.Resampling.BOX).get_flattened_data()) if value<150])
        if not 5<=len(vertical)<=25 or any(len(line)>8 for line in vertical):continue
        if (vertical[-1][-1]-vertical[0][0])*(bottom-top)<small.width*small.height*.02:continue
        score=sum(map(len,horizontal))+len(vertical)*4
        if best is None or score>best[0]:best=(score,angle,horizontal,vertical)
    if best is None:return None
    _,angle,horizontal,vertical=best;sx=image.width/small.width;sy=image.height/small.height
    return angle,[[round(x*sx) for x in line] for line in vertical],[[round(y*sy) for y in line] for line in horizontal]


def recover_ruled_region(path,groups):
    """Append a labelled image reading when primary OCR has no readable table header.

    Existing primary groups are retained verbatim, including partly read words.
    A single extra OCR call is permitted; failure leaves the primary data intact.
    """
    from PIL import Image,ImageDraw,ImageOps
    from collections import OrderedDict
    if any(all(label in re.sub(r'\s+','',''.join(w['text'] for w in words)) for label in ('품목','수량','단가','합계')) for words in groups.values()):return None
    try:
        with Image.open(path) as original:
            region=ruled_region(original)
            if region is None:return None
            angle,vertical,horizontal=region
            left,right=vertical[0][0],vertical[-1][-1]+1;top,bottom=horizontal[0][0],horizontal[-1][-1]+1
            processed=ImageOps.autocontrast(original.convert('L')).rotate(angle,fillcolor=255)
            draw=ImageDraw.Draw(processed)
            for line in vertical:draw.rectangle((line[0]-3,top,line[-1]+3,bottom),fill=255)
            for line in horizontal:draw.rectangle((left,line[0]-3,right,line[-1]+3),fill=255)
            # Include the explicit supplier and unit labels above the table.
            processed=processed.crop((0,0,original.width,min(original.height,bottom+8)))
            if processed.width*processed.height>5_000_000:return None
            with tempfile.TemporaryDirectory() as folder:
                target=Path(folder)/'ruled.png';processed.save(target)
                data=extract.run('tesseract',[target,'stdout','-l',extract.settings(),'--psm','6','-c','tessedit_create_tsv=1'],timeout=6)
            recovered=OrderedDict();cos=math.cos(math.radians(angle));sin=math.sin(math.radians(angle));cx=original.width/2;cy=original.height/2
            for word in csv.DictReader(io.StringIO(data),delimiter='\t'):
                if word.get('level')!='5' or not word.get('text','').strip():continue
                x,y,w,h=[int(word[k]) for k in ('left','top','width','height')]
                points=[(cx+cos*(a-cx)-sin*(b-cy),cy+sin*(a-cx)+cos*(b-cy)) for a,b in ((x,y),(x+w,y),(x,y+h),(x+w,y+h))]
                x0=max(0,math.floor(min(a for a,b in points)));y0=max(0,math.floor(min(b for a,b in points)))
                x1=min(original.width,math.ceil(max(a for a,b in points)));y1=min(original.height,math.ceil(max(b for a,b in points)))
                if x1<=x0 or y1<=y0:continue
                word.update(left=str(x0),top=str(y0),width=str(x1-x0),height=str(y1-y0),ruledRecovery=True)
                key=('RULED_ALTERNATIVE',word['block_num'],word['par_num'],word['line_num']);recovered.setdefault(key,[]).append(word)
            header=any(all(label in re.sub(r'\s+','',''.join(w['text'] for w in words)) for label in ('품목','수량','단가','합계')) for words in recovered.values())
            numeric=any(sum(bool(re.fullmatch(r'\d[\d,.]*',w['text'])) for w in words)>=3 for words in recovered.values())
            if not header or not numeric:return None
            groups.update(recovered)
            return {'method':'DESKEW_RULED_IMAGE_PSM6','bounds':[left,top,right-left,bottom-top],'angle':round(angle,2),'additionalPasses':1,'primaryRetained':True}
    except (extract.ExtractionError,OSError,ValueError,KeyError):return None


def reread_summary_lines(path,groups):
    """Read separated label/amount crops twice; preserve values when either is unclear."""
    from PIL import Image,ImageOps
    from document_review import kind_of,money_text,compact
    deadline=time.monotonic()+8;attempts=0
    with Image.open(path) as image,tempfile.TemporaryDirectory() as folder:
        def read(part,language,vote,last_psm='7'):
            x=min(int(w['left']) for w in part);y=min(int(w['top']) for w in part)
            right=max(int(w['left'])+int(w['width']) for w in part);bottom=max(int(w['top'])+int(w['height']) for w in part)
            if (right-x)*(bottom-y)>500_000:return None,[]
            crop=image.crop((max(0,x-5),max(0,y-5),min(image.width,right+5),min(image.height,bottom+5))).convert('RGB');readings=[]
            for scale,psm in ((1,'7'),(2,'7'),(3,last_psm)):
                if scale==3:
                    counted=Counter(value for reading in readings if (value:=vote(reading)) is not None)
                    if not counted or counted.most_common(1)[0][1]>=2:break
                remaining=deadline-time.monotonic()
                if remaining<.05:break
                target=Path(folder)/'summary.png';ImageOps.expand(crop.resize((crop.width*scale,crop.height*scale)),border=12,fill='white').save(target)
                try:reading=extract.run('tesseract',[target,'stdout','-l',language,'--psm',psm],timeout=min(2,remaining)).strip()
                except extract.ExtractionError:reading=''
                readings.append(reading)
            replacement=dict(part[0]);replacement.update(left=str(x),top=str(y),width=str(right-x),height=str(bottom-y))
            return replacement,readings
        def label_vote(reading):
            found,printed=kind_of(reading)
            return (found,compact(printed)) if found and compact(reading)==compact(printed) else None
        def amount_vote(reading):
            value=money_text(reading)
            return str(value) if value is not None and re.search(r'원|₩|KRW',reading,re.I) else None
        def agreed(readings,vote):
            counted=Counter(value for reading in readings if (value:=vote(reading)) is not None)
            top=counted.most_common(1)
            return top[0][0] if top and top[0][1]>=2 else None
        for key,words in list(groups.items()):
            text=' '.join(w['text'] for w in words);kind,label=kind_of(text)
            if re.search(r'USD|JPY|CNY|EUR|[$€¥]',text,re.I):continue
            suspected=kind or ('청구' in compact(text) and '합계' in compact(text))
            if not suspected or not re.search(r'\d',text):continue
            tail=compact(text)[len(compact(label)):].lstrip(':：=') if label else ''
            if kind and money_text(tail) is not None:continue
            if attempts>=4 or time.monotonic()>=deadline:break
            attempts+=1;split=next((i for i,w in enumerate(words) if re.search(r'\d',w['text'])),0)
            if not split:continue
            if not kind:
                replacement,readings=read(words[:split],extract.settings(),label_vote,'8');winner=agreed(readings,label_vote)
                if replacement and winner is not None:
                    replacement.update(text=next(reading for reading in readings if label_vote(reading)==winner),labelOriginal=' '.join(w['text'] for w in words[:split]),labelReadings=readings)
                    words=[replacement]+words[split:];groups[key]=words;split=1;kind=winner[0]
            if not kind:continue
            if money_text(' '.join(w['text'] for w in words[split:])) is not None:continue
            language='kor' if 'kor' in extract.settings().split('+') else extract.settings()
            replacement,readings=read(words[split:],language,amount_vote);winner=agreed(readings,amount_vote)
            if replacement and winner is not None:
                replacement.update(text=next(reading for reading in readings if amount_vote(reading)==winner),summaryOriginal=' '.join(w['text'] for w in words[split:]),summaryReadings=readings)
                groups[key]=words[:split]+[replacement]


def reread_receipt_tax(path,groups):
    """Recover a merged/missing tax glyph only from two matching labelled crops."""
    from PIL import Image,ImageOps
    deadline=time.monotonic()+6;attempts=0
    with Image.open(path) as image,tempfile.TemporaryDirectory() as folder:
        for key,words in list(groups.items()):
            text=re.sub(r'\s+','',''.join(w['text'] for w in words))
            if not re.match(r'^\d+(?:\.\d+)?(?:포장|pack|kg|g|ml|l|개)단가',text,re.I) or '세금합계' not in text:continue
            spans={}
            for index in range(len(words)):
                for size in (1,2):
                    label=re.sub(r'\s+','',''.join(w['text'] for w in words[index:index+size]))
                    if label in ('세금','합계'):spans.setdefault(label,(index,index+size))
            if len(spans)!=2 or spans['세금'][1]>spans['합계'][0]:continue
            if attempts>=3 or time.monotonic()>=deadline:break
            attempts+=1;start=spans['세금'][0];end=spans['합계'][1];part=words[start:end]
            x=min(int(w['left']) for w in part);y=min(int(w['top']) for w in part);right=max(int(w['left'])+int(w['width']) for w in part);bottom=max(int(w['top'])+int(w['height']) for w in part)
            if (right-x)*(bottom-y)>100_000:continue
            crop=image.crop((max(0,x-5),max(0,y-5),min(image.width,right+5),min(image.height,bottom+5))).convert('RGB');readings=[];values=[]
            for scale in (1,2):
                remaining=deadline-time.monotonic()
                if remaining<.05:break
                target=Path(folder)/'tax.png';ImageOps.expand(crop.resize((crop.width*scale,crop.height*scale)),border=12,fill='white').save(target)
                try:reading=extract.run('tesseract',[target,'stdout','-l',extract.settings(),'--psm','7'],timeout=min(2,remaining)).strip()
                except extract.ExtractionError:reading=''
                readings.append(reading);match=re.fullmatch(r'세\s*금\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*합\s*계',reading)
                if match:values.append(extract.numeric(match[1]))
            if len(values)==2 and values[0]==values[1]:
                replacement=dict(part[0]);replacement.update(text=readings[0],left=str(x),top=str(y),width=str(right-x),height=str(bottom-y),fieldOriginal=' '.join(w['text'] for w in part),fieldReadings=readings)
                groups[key]=words[:start]+[replacement]+words[end:]


def reread_tax_header(path,groups):
    """A missing tax-column label needs two matching literal Korean crop readings."""
    from PIL import Image,ImageOps
    deadline=time.monotonic()+4;attempts=0
    known={'번호','품','목','명','품목','품목명','상품명','상품','거래처','규격','수량','포','장','단가','포장단가','공','급','가','액','공급가액','합계','sku'}
    with Image.open(path) as image,tempfile.TemporaryDirectory() as folder:
        for words in groups.values():
            text=re.sub(r'\s+','',''.join(w['text'] for w in words))
            if not all(label in text for label in ('품목','수량','단가','합계')) or '세금' in text:continue
            for word in words:
                token=re.sub(r'\s+','',word['text']).casefold()
                if token in known or not re.fullmatch(r'[A-Za-z가-힣]{2,12}',token):continue
                if attempts>=2 or time.monotonic()>=deadline:return
                attempts+=1;x,y,w,h=[int(word[k]) for k in ('left','top','width','height')]
                if w*h>100_000:continue
                crop=image.crop((max(0,x-5),max(0,y-5),min(image.width,x+w+5),min(image.height,y+h+5))).convert('RGB');readings=[];labels=[]
                for scale in (1,2):
                    remaining=deadline-time.monotonic()
                    if remaining<.05:break
                    target=Path(folder)/'header.png';ImageOps.expand(crop.resize((crop.width*scale,crop.height*scale)),border=12,fill='white').save(target)
                    try:reading=extract.run('tesseract',[target,'stdout','-l',extract.settings(),'--psm','7'],timeout=min(2,remaining)).strip()
                    except extract.ExtractionError:reading=''
                    readings.append(reading);label=re.sub(r'\s+','',reading)
                    if label in ('세금','별도세금'):labels.append(label)
                if len(labels)==2 and labels[0]==labels[1]:
                    word.update(headerOriginal=word['text'],headerReadings=readings,text=readings[0])
                    break
