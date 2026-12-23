"""Read selected 10-Q reports published on issuer investor-relations sites.
No SEC proxy or workaround: direct issuer-published copies, strict statement rows.
"""
import json,re,sys,subprocess,urllib.request,urllib.parse,datetime,tempfile
from html.parser import HTMLParser
from pathlib import Path
C={
"0001326801":("Meta Platforms, Inc.","https://investor.atmeta.com/financials/","https://d18rn0p25nwr6d.cloudfront.net/CIK-0001326801/f03f693d-04ef-4df9-8bb9-d691bfe90133.pdf","2026-10-22"),
"0001050446":("Strategy Inc","https://www.strategy.com/financial-documents","https://assets.contentstack.io/v3/assets/bltf8d808d9b8cebd37/blt044cac78c09746fb/6ae9f24ed1a90da33e3f9fd6/form-10-q_11-02-2026.pdf","2026-11-02"),
"0000036104":("U.S. Bancorp","https://ir.usbank.com/financials/quarterly-results/default.aspx","https://s203.q4cdn.com/711684571/files/doc_financials/2026/q3/USB-3Q26-10-Q.pdf","2026-11-04"),
"0000070858":("Bank of America Corporation","https://investor.bankofamerica.com/quarterly-earnings","https://investor.bankofamerica.com/regulatory-and-other-filings/select-sec-filings/content/0000070858-26-000548/0000070858-26-000548.pdf","2026-10-30")
}
UA="CreditLens research (https://github.com/migueleldev/creditlens)"
def fetch(url,limit):
    req=urllib.request.Request(url,headers={"User-Agent":UA,"Accept":"*/*"})
    with urllib.request.urlopen(req,timeout=25) as r:
        data=r.read(limit+1)
        if len(data)>limit: raise ValueError("Source file too large")
        return data
class Links(HTMLParser):
    def __init__(self):super().__init__();self.links=[];self.href=None;self.text=""
    def handle_starttag(self,t,attrs):
        if t=="a": self.href=dict(attrs).get("href");self.text=""
    def handle_data(self,d):
        if self.href:self.text+=d
    def handle_endtag(self,t):
        if t=="a" and self.href:self.links.append((self.href," ".join(self.text.split())));self.href=None
def discover(index,cik):
    p=Links();p.feed(fetch(index,5_000_000).decode("utf-8","replace"))
    found=[]
    for href,t in p.links:
        u=urllib.parse.urljoin(index,href);path=urllib.parse.urlparse(u).path.lower()
        if path.endswith(".pdf") and (re.search(r"10[-_ ]?[qk]",path) or re.search(r"form\s*10-[qk]",t,re.I)):
            found.append(u)
    return list(dict.fromkeys(found))[:3]
def currency(page):
    if re.search(r"\b(?:in|dollars in)\s+thousands\b",page,re.I):return 1000
    if re.search(r"\b(?:in|dollars in)\s+millions\b",page,re.I):return 1000000
    return None
def row(page,pattern,mult):
    # A label at the start of a statement row, followed by two year columns.
    vals=[]
    for line in page.splitlines():
        m=re.match(r"^\s*(?:"+pattern+r")\s{2,}(.+)$",line,re.I)
        if not m:continue
        remainder=m.group(1).replace("$","").strip()
        match=re.fullmatch(r"(\(?-?[\d,]+(?:\.\d+)?\)?|[â€”â€“-])\s+(\(?-?[\d,]+(?:\.\d+)?\)?|[â€”â€“-])",remainder)
        if not match:continue
        x=match.group(1);v=0 if x in "â€”â€“-" else float(x.replace(",","").replace("(","-").replace(")",""))*mult
        vals.append(int(v))
    return vals[0] if vals and len(set(vals))==1 else None
def report_date(text):
    first=" ".join(text[:15000].split())
    m=re.search(r"(?:quarterly|annual|fiscal)\s+period\s+ended\s+([A-Za-z]+\s+\d{1,2},?\s+20\d{2})",first,re.I)
    if not m:m=re.search(r"(?:quarterly period|fiscal year)\s+ended\s+([A-Za-z]+\s+\d{1,2},?\s+20\d{2})",first,re.I)
    if not m:raise ValueError("Reporting period not established from cover")
    return datetime.datetime.strptime(m.group(1).replace(",",""),"%B %d %Y").date()
def parse(text,cik,issuer,url,filed):
    date=report_date(text)
    if date>datetime.date.today():raise ValueError("Future period")
    year=date.year
    # Prefer the primary statement near the front, not MD&A.
    pages=text.split("\f");p=None
    for i,pg in enumerate(pages[:55]):
        if re.search(r"statement[s]?\s+of\s+cash\s+flows",pg,re.I) and re.search(r"net cash (?:provided by|used in|provided by \(used in\)|\(used in\) provided by)\s+operating activities",pg,re.I) and re.search(r"investing activities",pg,re.I):
            merged=pg
            if not re.search(r"financing activities",pg,re.I) and i+1<len(pages):merged+="\n"+pages[i+1]
            if currency(merged) and str(year) in merged and re.search(r"(?:three|six|nine|twelve) months ended|year ended|years ended",merged,re.I):p=merged;break
    if not p:raise ValueError("Primary cash-flow statement with units not found")
    mult=currency(p)
    pat={"ocf":r"Net cash (?:provided by(?: \(used in\))?|used in|\(used in\) provided by) operating activities","net_income":r"Net (?:\(loss\) income|income \(loss\)|income|loss)(?: attributable to U\.S\. Bancorp)?","preferred_paid":r"(?:Cash )?dividends paid on preferred stock|Payments of preferred stock dividends|Preferred stock dividends paid|Cash paid for preferred stock dividends","capex":r"Purchases of property (?:and|,) equipment|Purchases of property, plant and equipment|Capital expenditures|Purchases of premises and equipment","total_dividends":r"(?:Cash )?dividends paid|Payments of dividends|Cash dividends and dividend equivalents paid"}
    m={k:row(p,v,mult) for k,v in pat.items()}
    for k in ("preferred_paid","capex","total_dividends"):
        if m[k] is not None:m[k]=abs(m[k])
    if m["ocf"] is None:raise ValueError("Operating cash flow could not be reconciled")
    if m["net_income"] is None:raise ValueError("Net income could not be reconciled")
    for pg in pages[:55]:
        if re.search(r"(?:consolidated |condensed consolidated )?balance sheets?",pg,re.I) and currency(pg) and re.search(r"(?:total assets|total liabilities)",pg,re.I):
            v=row(pg,r"Cash and cash equivalents",currency(pg))
            if v is not None:m["cash"]=v;break
    if m.get("cash") is None:m["cash"]=row(p,r"Cash and cash equivalents at (?:September 30|June 30|March 31|December 31)",mult)
    cf=m["ocf"]-m["capex"] if m["capex"] is not None else None
    cover=m["ocf"]/m["preferred_paid"] if m["preferred_paid"] and m["preferred_paid"]>0 else None
    end=date.isoformat();start=f"{year}-01-01"
    if date.month==12 and not re.search(r"year[s]? ended|twelve months ended",p,re.I):raise ValueError("Annual period not verified")
    return {"fundamentals":{"issuer":issuer,"cik":cik,"period_start":start,"period_end":end,"filed":filed,"form":"10-K" if date.month==12 else "10-Q","source":url,"method":"Issuer-published report, primary cash-flow statement; current-year column and explicit units. Missing rows unavailable.","metrics":m,"notes":["Public investor-relations PDF, not the SEC API."]},"coverage":{"ocf_coverage":cover,"fcf_proxy":cf},"checked_at":datetime.datetime.now(datetime.timezone.utc).isoformat(),"state":"current","origin":"Issuer investor relations","parse_version":2}
def run(cik):
    if cik not in C:raise ValueError("No verified public IR source configured for this issuer")
    issuer,index,fixed,filed=C[cik]
    try:urls=discover(index,cik)
    except Exception:urls=[]
    urls=list(dict.fromkeys(urls+[fixed]))
    results=[];errors=[]
    for u in urls:
        try:
            d=fetch(u,25_000_000)
            if not d.startswith(b"%PDF"):raise ValueError("Not a PDF")
            with tempfile.TemporaryDirectory() as td:
                p=Path(td)/"report.pdf";p.write_bytes(d)
                txt=subprocess.check_output(["pdftotext","-layout",str(p),"-"],timeout=35).decode("utf-8","replace")
            result=parse(txt,cik,issuer,u,filed if u==fixed else None)
            results.append(result)
            if result["fundamentals"]["period_end"]>="2026-09-30":break
        except Exception as e:errors.append(str(e)[:140])
    if not results:raise ValueError("; ".join(errors) or "No issuer report available")
    return max(results,key=lambda r:r["fundamentals"]["period_end"])
if __name__=="__main__":
    try:print(json.dumps(run(sys.argv[1])))
    except Exception as e:print(json.dumps({"error":str(e)}));sys.exit(1)
