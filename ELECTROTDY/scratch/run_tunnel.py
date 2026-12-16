import subprocess
import re
import time
import urllib.request
import threading
import os

URL_FILE = "/Users/shawn/ELECTRODY/scratch/current_tunnel_url.txt"
os.makedirs("/Users/shawn/ELECTRODY/scratch", exist_ok=True)

def pinger(url_holder):
    while True:
        time.sleep(45)
        url = url_holder.get("url")
        if url:
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'KeepAlive/1.0'})
                with urllib.request.urlopen(req, timeout=10) as response:
                    pass
            except Exception:
                pass

def run():
    url_holder = {"url": None}
    t = threading.Thread(target=pinger, args=(url_holder,), daemon=True)
    t.start()

    while True:
        cmd = [
            "ssh",
            "-o", "StrictHostKeyChecking=no",
            "-o", "ServerAliveInterval=15",
            "-o", "ServerAliveCountMax=3",
            "-R", "80:localhost:3000",
            "nokey@localhost.run"
        ]
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1
        )
        for line in proc.stdout:
            print(line, end="", flush=True)
            match = re.search(r'(https://[a-zA-Z0-9\.\-_]+\.lhr\.life)', line)
            if match:
                url = match.group(1)
                url_holder["url"] = url
                with open(URL_FILE, "w") as f:
                    f.write(url + "\n")
                print(f"\n[TUNNEL_ACTIVE_URL] {url}\n", flush=True)
        proc.wait()
        time.sleep(3)

if __name__ == "__main__":
    run()
