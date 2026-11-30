"""Render synthetic OCR receipts from an authorized catalog sample, without an AI call."""
import csv
import io
import os
from pathlib import Path

def render(text,kind):
    from PIL import Image,ImageDraw,ImageFont
    paths=[Path(os.getenv('WINDIR','C:/Windows'))/'Fonts/malgun.ttf',Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')]
    fontpath=next((path for path in paths if path.is_file()),None)
    if fontpath is None:raise ValueError('검증 이미지에 사용할 한글 글꼴이 없습니다. TXT 예시를 사용하거나 한글 글꼴을 준비하세요.')
    records=list(csv.reader(text.splitlines(),delimiter='\t'));header=records[1];values=records[2]
    widths=[280,330,430,130,140,210,170,220];font=ImageFont.truetype(str(fontpath),30);titlefont=ImageFont.truetype(str(fontpath),37)
    def wrap(value,width):
        lines=[];line=''
        for char in value:
            if line and font.getlength(line+char)>width-20:lines.append(line);line=''
            line+=char
        return lines+[line]
    cells=[wrap(value,width) for value,width in zip(values,widths)];height=240+max(len(lines) for lines in cells)*44
    image=Image.new('RGB',(sum(widths)+80,height),'white');draw=ImageDraw.Draw(image)
    draw.text((40,25),'SmartNF 검증 전용 문서 · 실제 청구서 아님',font=titlefont,fill='black')
    x=40
    for key,lines,width in zip(header,cells,widths):
        draw.text((x,110),key,font=font,fill='black')
        for i,line in enumerate(lines):draw.text((x,180+i*44),line,font=font,fill='black')
        x+=width
    output=io.BytesIO()
    if kind=='png':image.save(output,format='PNG');return output.getvalue()
    if kind=='pdf':
        from reportlab.pdfgen import canvas
        from reportlab.lib.utils import ImageReader
        pdf=canvas.Canvas(output,pagesize=(image.width/2,image.height/2));pdf.drawImage(ImageReader(image),0,0,width=image.width/2,height=image.height/2);pdf.save();return output.getvalue()
    raise ValueError('예시 파일 형식을 확인하세요.')
