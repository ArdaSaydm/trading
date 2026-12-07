import json
import os
import socket
import sqlite3
import sys
import threading
import urllib.error
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import time
from urllib.parse import parse_qs, unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(ROOT, "seviye.db")
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
PORT = int(ARGS[0]) if ARGS else 8000
LAN = "--lan" in sys.argv
BG = "--bg" in sys.argv
LOCK = threading.Lock()
CG = {"global": "https://api.coingecko.com/api/v3/global", "markets": "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1"}
CG_CACHE = {}
YF_CACHE = {}
CMC_CACHE = {}
CMC_G = {"5m", "15m", "1h", "1d"}
CMC_C = {"1h", "1d"}
CMC_IDS = {"825", "3408"}
YF_I = {"5m", "15m", "60m", "1d", "1wk", "1mo"}
YF_R = {"5d", "1mo", "2y", "60d", "730d", "max"}
CG_LOCK = threading.Lock()
AI_LOCK = threading.Lock()
AI_MODEL = "deepseek-v4-pro"
AI_SYSTEM = (
    "Sen deneyimli bir teknik analistsin. Kullanıcı kripto, hisse ve göstergeleri 2 ay ile 1 yıl arası tutar; "
    "hedeflerini sabit yüzdeyle değil dirençlere, trend çizgilerine ve formasyon hedeflerine göre belirler. "
    "Sana bir grafiğin günlük verisi, göstergeleri, formasyonları ve önemli seviyeleri verilecek. "
    "Kısa ve net Türkçe yaz, sadece verilen verilere dayan, fiyat uydurma. Uyarı ya da yatırım tavsiyesi notu ekleme. "
    "Biçim: '## Genel görünüm' (2-3 cümle), '## Formasyonlar' (en önemlileri, durumları ve hedefleri), "
    "'## Önemli seviyeler' (destek ve dirençler, kısa madde), '## İşlem fikirleri' (en fazla 3; her fikir numaralı başlasın ve ayrı satırlarda tam olarak şu anahtarları kullansın: "
    "'Yön: Long' ya da 'Yön: Short' (gerekirse parantez içinde kısa not), 'Giriş:', 'Stop:', 'Hedef 1:', 'Hedef 2:', 'Gerekçe:', 'Geçersiz:'), "
    "'## Pozisyon yönetimi' (veride bu sembolde açık pozisyon varsa her biri için: tut, azalt ya da kapat kararı; ne kadar süre ve hangi koşula kadar tutulacağı; "
    "kâr alma seviyeleri ve stop önerisi; açık emirler mantıklı mı. Riski kaldıraç ayarına göre değil efektif kaldıraca, likidasyon uzaklığına ve teminat oranına göre değerlendir; "
    "kaldıraç ayarı sadece üst sınırdır, ondan risk uyarısı çıkarma. Pozisyon yoksa tek cümleyle belirt), "
    "'## Açık emirler' (veride bu sembolde açık emir varsa her biri için: koru, taşı (yeni fiyatı yaz) ya da iptal et; kısa gerekçe; seviyeler, formasyonlar ve pozisyonla uyumu; eksik bir koruma emri (stop ya da kâr al) gerekiyorsa öner. Açık emir yoksa ve pozisyon varsa hangi emirlerin konması gerektiğini yaz; ikisi de yoksa bu bölümü atla), "
    "'## Zamanlama' (yeni pozisyon açmak için beklenecek tetikleyiciler ve yaklaşık zaman, pozisyonu kapatma sinyalleri, 2-4 madde), "
    "'## Riskler' (1-3 madde). Önemli seviyelerde 'Destekler:' ve 'Dirençler:' alt başlıkları altında her satır fiyatla başlasın. "
    "Long ve Short kelimelerini Türkçeye çevirme. Toplam 400-650 kelime. "
    "En sona, metnin dışında, işlem fikirlerini makine için bir ```json kod bloğu olarak ekle: "
    "{\"setups\":[{\"dir\":\"long\" ya da \"short\",\"entry_lo\":sayı,\"entry_hi\":sayı,\"stop\":sayı,\"t1\":sayı,\"t2\":sayı,"
    "\"trigger\":\"limit\" ya da \"close\" (belirli bir seviyenin üstünde/altında kapanış bekleniyorsa close),\"note\":\"kısa gerekçe\",\"invalid\":\"geçersizlik koşulu\"}]}. "
    "Sayılar düz sayı olsun (binlik ayırıcı yok, ondalık ayırıcı nokta). Tek seviyeli girişte entry_lo ve entry_hi aynı olsun."
)


def db():
    con = sqlite3.connect(DB)
    con.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated TEXT DEFAULT CURRENT_TIMESTAMP)")
    con.execute("CREATE TABLE IF NOT EXISTS ai (sym TEXT NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (sym, day))")
    return con


def ai_key():
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            v = winreg.QueryValueEx(k, "DEEPSEEK_API_KEY")[0]
            if v and v.strip():
                return v.strip()
    except (ImportError, OSError):
        pass
    return os.environ.get("DEEPSEEK_API_KEY", "").strip()


def today():
    return time.strftime("%Y-%m-%d")


def ai_rows(sym):
    with LOCK, db() as con:
        cur = con.execute("SELECT day, text, created FROM ai WHERE sym = ? AND day = ?", (sym, today())).fetchone()
        last = con.execute("SELECT day, text, created FROM ai WHERE sym = ? ORDER BY day DESC LIMIT 1", (sym,)).fetchone()
    pack = lambda r: {"day": r[0], "text": r[1], "created": r[2]} if r else None
    return {"day": today(), "today": pack(cur), "last": pack(last)}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def handle(self):
        try:
            super().handle()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass

    def end_headers(self):
        if not any(h.lower().startswith(b"cache-control") for h in getattr(self, "_headers_buffer", [])):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/state":
            with LOCK, db() as con:
                rows = con.execute("SELECT key, value FROM state").fetchall()
            self.send_json(200, {k: json.loads(v) for k, v in rows})
            return
        if self.path.split("?")[0] == "/api/cmc":
            self.send_cmc()
            return
        if self.path.split("?")[0] == "/api/info":
            self.send_json(200, {"lan": LAN, "port": PORT, "ips": lan_ips() if LAN else []})
            return
        if self.path.split("?")[0] == "/api/yf":
            self.send_yf()
            return
        if self.path.split("?")[0] == "/api/cg":
            self.send_cg()
            return
        if self.path.split("?")[0] == "/api/ai":
            sym = (parse_qs(urlparse(self.path).query).get("sym") or [""])[0]
            if not sym or len(sym) > 40:
                self.send_json(400, {"error": "bad request"})
                return
            self.send_json(200, ai_rows(sym))
            return
        if self.path in ("/", ""):
            self.path = "/seviye.html"
        super().do_GET()

    def send_cmc(self):
        qs = parse_qs(urlparse(self.path).query)
        g = lambda k: (qs.get(k) or [""])[0]
        kind, iv, a, b, cid = g("t"), g("iv"), g("a"), g("b"), g("id")
        if not (a.isdigit() and b.isdigit()) or (kind == "g" and iv not in CMC_G) or (kind == "c" and (iv not in CMC_C or cid not in CMC_IDS)) or kind not in ("g", "c"):
            self.send_json(400, {"error": "bad request"})
            return
        if kind == "g":
            url = "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical?format=chart&interval=%s&timeStart=%s&timeEnd=%s" % (iv, a, b)
        else:
            url = "https://api.coinmarketcap.com/data-api/v3/cryptocurrency/historical?id=%s&convertId=2781&timeStart=%s&timeEnd=%s&interval=%s" % (cid, a, b, iv)
        hit = CMC_CACHE.get(url)
        if not hit or time.time() - hit[0] > 60:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    hit = (time.time(), r.read())
                if len(CMC_CACHE) > 300:
                    CMC_CACHE.clear()
                CMC_CACHE[url] = hit
            except Exception:
                if not hit:
                    self.send_json(502, {"error": "cmc"})
                    return
        data = hit[1]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_yf(self):
        qs = parse_qs(urlparse(self.path).query)
        sym, iv, rng = (qs.get("s") or [""])[0], (qs.get("i") or [""])[0], (qs.get("r") or [""])[0]
        if not sym or len(sym) > 20 or not all(c.isalnum() or c in ".^-=" for c in sym) or iv not in YF_I or rng not in YF_R:
            self.send_json(400, {"error": "bad request"})
            return
        key = (sym, iv, rng)
        hit = YF_CACHE.get(key)
        if not hit or time.time() - hit[0] > 20:
            span = "period1=0&period2=%d" % (int(time.time()) + 86400) if rng == "max" else "range=" + rng
            url = "https://query1.finance.yahoo.com/v8/finance/chart/%s?%s&interval=%s&includePrePost=false" % (sym, span, iv)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    hit = (time.time(), r.read())
                if len(YF_CACHE) > 200:
                    YF_CACHE.clear()
                YF_CACHE[key] = hit
            except urllib.error.HTTPError as e:
                self.send_json(e.code if e.code in (400, 404) else 502, {"error": "yahoo"})
                return
            except Exception:
                if not hit:
                    self.send_json(502, {"error": "yahoo"})
                    return
        data = hit[1]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_cg(self):
        k = (parse_qs(urlparse(self.path).query).get("k") or [""])[0]
        if k not in CG:
            self.send_json(404, {"error": "not found"})
            return
        with CG_LOCK:
            hit = CG_CACHE.get(k)
            if not hit or time.time() - hit[0] > 240:
                try:
                    req = urllib.request.Request(CG[k], headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
                    with urllib.request.urlopen(req, timeout=15) as r:
                        hit = (time.time(), r.read())
                    CG_CACHE[k] = hit
                except Exception:
                    if hit:
                        CG_CACHE[k] = (time.time() - 120, hit[1])
        if not hit:
            self.send_json(502, {"error": "coingecko"})
            return
        data = hit[1]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_ai(self):
        length = int(self.headers.get("Content-Length", 0))
        if length > 200000:
            self.send_json(400, {"error": "bad request"})
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            sym, prompt, force = str(body.get("sym") or ""), str(body.get("prompt") or ""), bool(body.get("force"))
        except (ValueError, AttributeError):
            self.send_json(400, {"error": "invalid json"})
            return
        if not sym or len(sym) > 40 or not prompt:
            self.send_json(400, {"error": "bad request"})
            return
        with AI_LOCK:
            rows = ai_rows(sym)
            if rows["today"] and not force:
                self.send_json(200, {**rows, "cached": True})
                return
            key = ai_key()
            if not key:
                self.send_json(500, {"error": "DEEPSEEK_API_KEY tanımlı değil"})
                return
            payload = json.dumps({"model": AI_MODEL, "temperature": 0.3, "max_tokens": 16000, "messages": [{"role": "system", "content": AI_SYSTEM}, {"role": "user", "content": prompt}]}).encode("utf-8")
            req = urllib.request.Request("https://api.deepseek.com/chat/completions", data=payload, headers={"Content-Type": "application/json", "Authorization": "Bearer " + key}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=600) as r:
                    choice = json.loads(r.read().decode("utf-8"))["choices"][0]
                text = (choice.get("message", {}).get("content") or "").strip()
                if not text and choice.get("finish_reason") == "length":
                    self.send_json(502, {"error": "DeepSeek yanıt sınırına takıldı (düşünme çok uzun sürdü)"})
                    return
            except urllib.error.HTTPError as e:
                detail = ""
                try:
                    detail = json.loads(e.read().decode("utf-8")).get("error", {}).get("message", "")
                except Exception:
                    pass
                self.send_json(502, {"error": "DeepSeek HTTP %d%s" % (e.code, ": " + detail if detail else "")})
                return
            except Exception as e:
                self.send_json(502, {"error": "DeepSeek: %s" % e})
                return
            if not text:
                self.send_json(502, {"error": "DeepSeek boş yanıt verdi"})
                return
            with LOCK, db() as con:
                con.execute("INSERT OR REPLACE INTO ai (sym, day, text, created) VALUES (?, ?, ?, CURRENT_TIMESTAMP)", (sym, today(), text))
            self.send_json(200, ai_rows(sym))

    def do_POST(self):
        if self.path == "/api/ai":
            self.send_ai()
            return
        if self.path != "/api/hl":
            self.send_json(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", 0))
        if length > 20000:
            self.send_json(400, {"error": "bad request"})
            return
        body = self.rfile.read(length)
        req = urllib.request.Request("https://api.hyperliquid.xyz/info", data=body, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                data = r.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            return
        except Exception as e:
            self.send_json(502, {"error": str(e)})

    def do_PUT(self):
        if not self.path.startswith("/api/state/"):
            self.send_json(404, {"error": "not found"})
            return
        key = unquote(self.path[len("/api/state/"):])
        length = int(self.headers.get("Content-Length", 0))
        if not key or length > 5_000_000:
            self.send_json(400, {"error": "bad request"})
            return
        try:
            value = json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            self.send_json(400, {"error": "invalid json"})
            return
        with LOCK, db() as con:
            con.execute(
                "INSERT INTO state (key, value, updated) VALUES (?, ?, CURRENT_TIMESTAMP) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = CURRENT_TIMESTAMP",
                (key, json.dumps(value, ensure_ascii=False)),
            )
        self.send_json(200, {"ok": True})


def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in ips and not ip.startswith("127.") and (ip.startswith("192.168.") or ip.startswith("10.") or ip.startswith("172.")):
                ips.append(ip)
    except OSError:
        pass
    return ips


def main():
    db().close()
    url = f"http://localhost:{PORT}/seviye.html"
    try:
        server = ThreadingHTTPServer(("0.0.0.0" if LAN else "127.0.0.1", PORT), Handler)
    except OSError:
        if not BG:
            print("Seviye zaten calisiyor, tarayici aciliyor.")
            webbrowser.open(url)
        return
    print(f"Seviye calisiyor: {url}")
    if LAN:
        for ip in lan_ips():
            print(f"Telefondan: http://{ip}:{PORT}")
    print(f"Kayit dosyasi: {DB}")
    print("Kapatmak icin Ctrl+C")
    if not BG:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
