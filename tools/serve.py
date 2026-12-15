"""Local server for the simulator: serves _BattleSim with UTF-8 charsets (sim.html has no <meta charset>,
because the claude.ai artifact skeleton adds one; a plain http.server would make browsers guess EUC-KR).
Usage: python tools/serve.py [port] [folder]   (folder 생략 시 저장소 루트, 배포판 확인은 dist)"""
import http.server, os, sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
if len(sys.argv) > 2: ROOT = os.path.abspath(sys.argv[2])

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map, **{
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.pak': 'application/octet-stream',
    })

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    # 모드별 주소(V1.56): /battle/ · /code/ · /equip/ · /report/ 는 sandbox.html 을 그대로 내보낸다(배포판은 빌드가 같은 파일을 만든다)
    def translate_path(self, path):
        import re
        if re.match(r'^/(battle|code|equip|report)/?(\?.*)?$', path): path = '/sandbox.html'
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f'LO Battle Simulator: http://localhost:{port}  (Ctrl+C or close this window to stop)')
    # Windows: SO_REUSEADDR lets a second server bind a busy port and steal requests; refuse instead.
    http.server.ThreadingHTTPServer.allow_reuse_address = False
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
