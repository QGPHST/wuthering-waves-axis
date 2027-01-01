"""Static PE/resource/packed payload check; never executes a Windows image."""
import argparse
import hashlib
import json
import mmap
import os
from pathlib import Path
import struct
import xml.etree.ElementTree as ET

def require(c, what):
    if not c:
        raise ValueError(what)

def u16(b,o):
    return struct.unpack_from("<H",b,o)[0]

def u32(b,o):
    return struct.unpack_from("<I",b,o)[0]

def resources(b):
    require(b[:2] == b"MZ", "not PE")
    p=u32(b,0x3c)
    require(b[p:p+4]==b"PE\0\0" and u16(b,p+4)==0x8664,"not x64 PE")
    sections=u16(b,p+6); opt=p+24; optsize=u16(b,p+20)
    require(u16(b,opt)==0x20b and optsize>=144,"not PE32+")
    require(u32(b,opt+108)>=3,"resource directory absent")
    rva,size=struct.unpack_from("<II",b,opt+112+16)
    def offset(v,n):
        for i in range(sections):
            q=opt+optsize+i*40
            va=u32(b,q+12); raw=u32(b,q+16); ptr=u32(b,q+20)
            if va<=v and v-va+n<=raw:
                require(ptr+v-va+n<=len(b),"resource exceeds mapped file")
                return ptr+v-va
        raise ValueError("resource RVA not backed by raw bytes")
    base=offset(rva,size)
    def children(rel):
        require(rel+16<=size,"resource directory bounds")
        count=u16(b,base+rel+12)+u16(b,base+rel+14)
        require(rel+16+8*count<=size,"resource entries bounds")
        return [struct.unpack_from("<II",b,base+rel+16+i*8) for i in range(count)]
    def lookup(rel,key):
        def found(k):
            if isinstance(key,int):
                return k==key
            if not k&0x80000000:
                return False
            no=k&0x7fffffff
            require(no+2<=size,"resource name bounds")
            length=u16(b,base+no)
            require(no+2+2*length<=size,"resource name bounds")
            return b[base+no+2:base+no+2+2*length].decode("utf-16-le")==key
        matches=[v for k,v in children(rel) if found(k)]
        require(len(matches)==1,"missing or duplicate numeric resource")
        return matches[0]
    def resource(typeid,nameid):
        level=lookup(0,typeid)
        require(level&0x80000000,"invalid type node")
        names=lookup(level&0x7fffffff,nameid)
        require(names&0x80000000,"invalid name node")
        langs=children(names&0x7fffffff)
        require(len(langs)==1,"ambiguous language resource")
        _,item=langs[0]
        require(not item&0x80000000 and item+16<=size,"invalid resource entry")
        va,n,_,_=struct.unpack_from("<IIII",b,base+item)
        off=offset(va,n)
        return off,n
    return resource

def verify_manifest(b, lookup, level):
    off,n=lookup(24,1)
    raw=b[off:off+n]
    if raw[:2] in (b"\xff\xfe", b"<\0"):
        manifest=ET.fromstring(raw.decode("utf-16-le").lstrip("\ufeff").rstrip("\0"))
    elif raw[:2] == b"\xfe\xff":
        manifest=ET.fromstring(raw.decode("utf-16-be").lstrip("\ufeff").rstrip("\0"))
    else:
        manifest=ET.fromstring(raw.rstrip(b"\0"))
    nodes=[v for v in manifest.iter() if v.tag.split("}")[-1]=="requestedExecutionLevel"]
    require(len(nodes)==1 and nodes[0].attrib.get("level")==level and nodes[0].attrib.get("uiAccess")=="false","unexpected manifest")

def verify_app_security(b, lookup, archive):
    sentinel=b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"
    first=b.find(sentinel)
    require(first>=0 and b.find(sentinel,first+len(sentinel))<0,"missing/ambiguous fuse wire")
    p=first+len(sentinel)
    require(p+8<=len(b) and b[p]==1 and 6<=b[p+1] and p+2+b[p+1]<=len(b),"invalid fuse wire")
    for index, state in ((0,48),(2,48),(3,48),(4,49),(5,49)):
        require(b[p+2+index]==state,"unexpected actual Electron fuse "+str(index))
    off,n=lookup("INTEGRITY","ELECTRONASAR")
    items=json.loads(b[off:off+n].decode("utf-8"))
    require(isinstance(items,list),"invalid ASAR integrity data")
    entry=[x for x in items if isinstance(x,dict) and x.get("file","").replace("\\","/")=="resources/app.asar"]
    require(len(entry)==1 and entry[0].get("alg")=="SHA256","missing ASAR integrity record")
    with archive.open("rb") as f:
        sizebuf=f.read(8)
        require(len(sizebuf)==8 and u32(sizebuf,0)==4,"invalid asar size pickle")
        size=u32(sizebuf,4)
        require(8<=size<=64*1024*1024,"invalid asar header size")
        header=f.read(size)
        require(len(header)==size,"truncated asar header")
        length=u32(header,4)
        require(u32(header,0)<=size-4 and 0<length<=size-8,"invalid asar string pickle")
        content=header[8:8+length].decode("utf-8").encode("utf-8")
    require(hashlib.sha256(content).hexdigest()==entry[0].get("value"),"actual ASAR header digest differs from embedded resource")
    print("Electron actual fuse wire and embedded ASAR header digest are consistent")

def sha_file(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def expected_tree(base):
    files={}
    for root, dirs, names in os.walk(base,followlinks=False):
        for name in dirs+names:
            p=Path(root)/name
            a=getattr(p.lstat(),"st_file_attributes",0)
            require(not p.is_symlink() and not a & 0x400,"reparse/symlink payload input")
        for name in names:
            p=Path(root)/name
            rel=p.relative_to(base).as_posix()
            key=rel.casefold()
            require(key not in files and p.is_file(),"duplicate or nonregular input")
            files[key]=(rel,p.stat().st_size,sha_file(p))
    return files

def verify_payload(b,lookup,expected):
    off,n=lookup(10,101)
    require(n>=12 and b[off:off+8]==b"WWAXPAY1","invalid trusted payload magic")
    count=u32(b,off+8); cur=off+12; end=off+n
    require(count==len(expected),"payload file count differs")
    for name in ("WWAxis.exe","resources/trusted-launch/wwaxis-update-bridge.exe"):
        require(name.casefold() in expected and expected[name.casefold()][0]==name,
                "noncanonical internal image name: "+name)
    seen=set()
    for _ in range(count):
        require(cur+12<=end,"truncated record")
        plen,size=struct.unpack_from("<IQ",b,cur);cur+=12
        require(0<plen<=32768 and cur+plen+size<=end,"invalid record size")
        rel=b[cur:cur+plen].decode("utf-8",errors="strict");cur+=plen
        parts=rel.split("/")
        require(all(p and p not in (".","..") and not any(c in p for c in "\\:\0") for p in parts),"invalid relative path")
        key=rel.casefold();require(key not in seen and key in expected,"unexpected or duplicate payload file")
        spelling,length,digest=expected[key]
        require(rel==spelling and size==length,"payload path or size differs")
        h=hashlib.sha256()
        view=memoryview(b)[cur:cur+size]
        try:
            h.update(view)
        finally:
            view.release()
        require(h.hexdigest()==digest,"payload bytes differ: "+rel)
        cur+=size;seen.add(key)
    require(cur==end and len(seen)==len(expected),"payload trailing/missing bytes")

def check(file,level,expected=None,extra=None,asar=None):
    require(file.is_file(),"missing image: "+file.name)
    with file.open("rb") as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as b:
        lookup=resources(b)
        verify_manifest(b,lookup,level)
        if asar:
            verify_app_security(b,lookup,asar)
        if expected is not None:
            verify_payload(b,lookup,expected)
        if extra:
            for rid, original in extra:
                bitmap=201<=rid<=203
                off,n=lookup(2 if bitmap else 10,rid)
                raw=b[off:off+n]
                if bitmap:
                    # RT_BITMAP stores the DIB, not the 14-byte BMP file header.
                    source=original.read_bytes()
                    require(source[:2]==b"BM" and u32(source,2)==len(source),"invalid BMP source")
                    require(raw==source[14:],"bitmap resource differs from source DIB")
                elif original is not None:
                    require(n==original.stat().st_size and hashlib.sha256(raw).hexdigest()==sha_file(original),"extra resource mismatch")
                if rid in (102,103,104):
                    verify_manifest(raw,resources(raw),"requireAdministrator")
    print(file.name+": x64 / "+level+" / uiAccess=false"+(" / payload="+str(len(expected))+" files exact" if expected is not None else ""))

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--unpacked",type=Path,required=True);p.add_argument("--setup",type=Path);p.add_argument("--portable",type=Path)
    p.add_argument("--uninstaller",type=Path);p.add_argument("--installed-launch",type=Path);p.add_argument("--installed-dispatch",type=Path);p.add_argument("--assets",type=Path)
    a=p.parse_args()
    require(a.setup or a.portable,"no outer executable")
    tree=expected_tree(a.unpacked)
    check(a.unpacked/"WWAxis.exe","asInvoker",asar=a.unpacked/"resources/app.asar")
    check(a.unpacked/"resources/trusted-launch/wwaxis-update-bridge.exe","asInvoker")
    if a.setup:
        require(a.assets,"setup resource mapping required")
        if a.uninstaller:
            check(a.uninstaller,"requireAdministrator")
        if a.installed_launch:
            check(a.installed_launch,"requireAdministrator")
        if a.installed_dispatch:
            check(a.installed_dispatch,"requireAdministrator")
        check(a.setup,"requireAdministrator",tree,[(102,a.uninstaller),(103,a.installed_launch),(104,a.installed_dispatch),(201,a.assets/"bg-setup.bmp"),(202,a.assets/"bg-progress.bmp"),(203,a.assets/"bg-finish.bmp")])
    if a.portable:
        check(a.portable,"requireAdministrator",tree)
    print("Static mapping matched; no runtime ACL, UAC or execution assertion")
if __name__=="__main__":
    main()
