#!/usr/bin/env python3
"""Single-process Safari job-site inspection; never prints or stores cookies."""
import argparse
import struct
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

ALLOWED_ROOTS = ("zhaopin.com",)
COOKIE_SOURCE = Path.home() / "Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies"
SNAPSHOT = """return {url:location.href,title:document.title,text:document.body.innerText.slice(0,18000),links:[...document.querySelectorAll('a[href]')].map(e=>({text:e.innerText.trim(),href:e.href})).filter(e=>e.text).slice(0,100),controls:[...document.querySelectorAll('button,input,[role=button]')].map(e=>({tag:e.tagName,text:e.innerText||'',placeholder:e.placeholder||'',type:e.type||'',cls:e.className||''})).slice(0,70)};"""

def allowed(url):
    parsed = urllib.parse.urlparse(url)
    return parsed.scheme == "https" and any(parsed.hostname == d or (parsed.hostname or "").endswith("." + d) for d in ALLOWED_ROOTS)

def parse_binarycookies(data, root):
    """Decode values only for the approved domain; preserve supported flags."""
    cookies = []
    assert data[:4] == b"cook", "not binarycookies"
    npages = struct.unpack(">I", data[4:8])[0]
    sizes = struct.unpack(">%dI" % npages, data[8:8 + 4 * npages])
    off = 8 + 4 * npages
    for ps in sizes:
        page = data[off:off + ps]
        off += ps
        if page[:4] != struct.pack(">I", 0x00000100):
            continue
        n = struct.unpack("<I", page[4:8])[0]
        for co in struct.unpack("<%dI" % n, page[8:8 + 4 * n]):
            try:
                size, _, flags = struct.unpack("<III", page[co:co + 12])
                uoff, noff, poff, voff = struct.unpack("<IIII", page[co + 16:co + 32])
                def rs(o):
                    start = co + o
                    end = page.index(b"\x00", start, co + size)
                    return page[start:end].decode("utf-8", "replace")
                domain = rs(uoff)
                if not (domain.lstrip(".") == root or domain.lstrip(".").endswith("." + root)):
                    continue
                cookie = {"url":domain,"name":rs(noff),"path":rs(poff),"value":rs(voff),"httpOnly":bool(flags & 4)}
                expiry_seconds = struct.unpack("<d", page[co + 40:co + 48])[0]
                if expiry_seconds > 0:
                    expires = datetime(2001,1,1,tzinfo=timezone.utc) + timedelta(seconds=expiry_seconds)
                    if expires <= datetime.now(timezone.utc):
                        continue
                    cookie["expiry"] = int(expires.timestamp())
                cookies.append(cookie)
            except (ValueError, OverflowError, struct.error):
                continue
    return cookies

class Browser:
    def __init__(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self.proc = None
        self.sid = None
    def request(self, method, path, data=None, timeout=60):
        req = urllib.request.Request(self.base + path, data=json.dumps(data).encode() if data is not None else None, headers={"Content-Type":"application/json"}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body=json.load(r)
        except urllib.error.HTTPError as e:
            body=json.load(e)
        value=body.get("value")
        if isinstance(value,dict) and value.get("error"):
            raise RuntimeError(str(value.get("error"))+": "+str(value.get("message",""))[:300])
        return value
    def start(self):
        self.proc=subprocess.Popen(["/usr/bin/safaridriver","-p",str(self.port)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        deadline=time.monotonic()+12
        while time.monotonic()<deadline:
            if self.proc.poll() is not None:
                raise RuntimeError("Safari driver exited; check whether another automation session is active")
            try:
                if self.request("GET","/status",timeout=2).get("ready"):
                    break
            except (OSError,urllib.error.URLError):
                pass
            time.sleep(0.3)
        else:
            raise RuntimeError("Safari driver did not become ready within the startup deadline")
        self.sid=self.request("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"safari"}}})["sessionId"]
        self.request("POST",f"/session/{self.sid}/timeouts",{"pageLoad":45000,"script":30000})
        self.do("POST","/window/rect",{"x":30,"y":30,"width":1440,"height":1000})
    def do(self, method, endpoint, payload=None):
        return self.request(method,f"/session/{self.sid}"+endpoint,payload)
    def goto(self,url):
        if not allowed(url):
            raise ValueError("Navigation outside approved job sites is forbidden")
        self.do("POST","/url",{"url":url})
    def js(self,script):
        return self.do("POST","/execute/sync",{"script":script,"args":[]})
    def login(self,root):
        if root != "zhaopin.com":
            raise ValueError("Only Zhaopin login is supported")
        self.goto("https://www."+root+"/")
        selected=parse_binarycookies(COOKIE_SOURCE.read_bytes(), root)
        added=0
        for c in selected:
            payload={"name":c["name"],"value":c["value"],"domain":c["url"],"path":c["path"] or "/","secure":True,"httpOnly":c["httpOnly"]}
            if "expiry" in c:payload["expiry"]=c["expiry"]
            try:
                self.do("POST","/cookie",{"cookie":payload})
                added+=1
            except RuntimeError:
                continue
        self.goto("https://www."+root+"/")
        return {"root":root,"imported_cookie_count":added}
    def settle(self,seconds=6):
        deadline=time.monotonic()+seconds
        previous=None
        stable=0
        while time.monotonic()<deadline:
            state=self.js("return {ready:document.readyState,n:document.body?document.body.innerText.length:0};")
            if state==previous and state.get("n",0)>300:
                stable+=1
                if stable>=2:
                    return state
            else:
                stable=0
            previous=state
            time.sleep(0.7)
        raise RuntimeError("Page content did not stabilize within the deadline")
    def close(self):
        if self.sid:
            try:self.do("DELETE","")
            except Exception:pass
        if self.proc:
            self.proc.terminate()
            try:self.proc.wait(timeout=6)
            except subprocess.TimeoutExpired:self.proc.kill()
