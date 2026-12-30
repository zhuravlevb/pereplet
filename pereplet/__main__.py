import uvicorn

from .api import create_app
from .config import Settings

if __name__ == "__main__":
    settings = Settings.load()
    uvicorn.run(
        create_app(settings), host="127.0.0.1", port=settings.port, proxy_headers=False, access_log=False
    )
