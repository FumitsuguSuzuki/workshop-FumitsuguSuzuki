// Pomodoro timer app
package main

import (
	"embed"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"time"
)

//go:embed web
var embeddedWeb embed.FS

// 配信を許可する静的ファイル。ここにないファイル（テストコードなど）は公開しない。
var publicAssets = []string{
	"styles.css",
	"app.js",
	"timer.js",
	"storage.js",
}

func main() {
	addr := flag.String("addr", "localhost:8080", "listen address")
	flag.Parse()

	assets, err := fs.Sub(embeddedWeb, "web")
	if err != nil {
		log.Fatalf("failed to load web assets: %v", err)
	}

	server := &http.Server{
		Addr:              *addr,
		Handler:           newHandler(assets),
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("listening on http://%s", *addr)
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("server stopped: %v", err)
	}
}

// newHandler returns the HTTP handler that serves the app's pages and static files from assets.
func newHandler(assets fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", serveAsset(assets, "index.html"))
	for _, name := range publicAssets {
		mux.HandleFunc("GET /"+name, serveAsset(assets, name))
	}
	return mux
}

func serveAsset(assets fs.FS, name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, assets, name)
	}
}
