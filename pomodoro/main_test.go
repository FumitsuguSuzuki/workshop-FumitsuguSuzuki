package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
)

func embeddedAssets(t *testing.T) fs.FS {
	t.Helper()
	assets, err := fs.Sub(embeddedWeb, "web")
	if err != nil {
		t.Fatal(err)
	}
	return assets
}

func TestHandlerResponses(t *testing.T) {
	handler := newHandler(embeddedAssets(t))

	tests := []struct {
		name            string
		method          string
		path            string
		wantStatus      int
		wantContentType string
	}{
		{name: "top page", method: http.MethodGet, path: "/", wantStatus: http.StatusOK, wantContentType: "text/html"},
		{name: "static file", method: http.MethodGet, path: "/styles.css", wantStatus: http.StatusOK, wantContentType: "text/css"},
		{name: "HEAD top page", method: http.MethodHead, path: "/", wantStatus: http.StatusOK, wantContentType: "text/html"},
		{name: "unknown path", method: http.MethodGet, path: "/missing", wantStatus: http.StatusNotFound},
		// トップページは "/" だけで表示し、/index.html は公開しない
		{name: "index.html directly", method: http.MethodGet, path: "/index.html", wantStatus: http.StatusNotFound},
		{name: "POST top page", method: http.MethodPost, path: "/", wantStatus: http.StatusMethodNotAllowed},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(tt.method, tt.path, nil))

			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, tt.wantContentType) {
				t.Errorf("Content-Type = %q, want prefix %q", got, tt.wantContentType)
			}
		})
	}
}

func TestHandlerDoesNotServeNonPublicFiles(t *testing.T) {
	assets := fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html>")},
		"timer.test.js": {Data: []byte("// test")},
	}

	rec := httptest.NewRecorder()
	newHandler(assets).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/timer.test.js", nil))

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestPublicAssetsAreEmbedded(t *testing.T) {
	assets := embeddedAssets(t)

	for _, name := range append([]string{"index.html"}, publicAssets...) {
		if _, err := fs.Stat(assets, name); err != nil {
			t.Errorf("public asset %q is not embedded: %v", name, err)
		}
	}
}

var assetReference = regexp.MustCompile(`(?:href|src)="([^"]+)"`)

// HTML から読み込むファイルを publicAssets に登録し忘れると、ブラウザーで 404 になる。
func TestIndexReferencesOnlyServedAssets(t *testing.T) {
	assets := embeddedAssets(t)
	index, err := fs.ReadFile(assets, "index.html")
	if err != nil {
		t.Fatal(err)
	}
	handler := newHandler(assets)
	base := &url.URL{Path: "/"}

	for _, match := range assetReference.FindAllStringSubmatch(string(index), -1) {
		ref, err := url.Parse(match[1])
		if err != nil {
			t.Errorf("invalid reference %q: %v", match[1], err)
			continue
		}
		if ref.Scheme != "" || ref.Host != "" || ref.Path == "" {
			continue
		}
		path := base.ResolveReference(ref).Path

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusOK {
			t.Errorf("index.html references %q, but GET %s returned %d", match[1], path, rec.Code)
		}
	}
}

var moduleImport = regexp.MustCompile(`(?m)^\s*(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]`)

// JavaScript モジュールの import 先も publicAssets に登録されていないと、ブラウザーで読み込みに失敗する。
func TestModuleImportsAreServed(t *testing.T) {
	assets := embeddedAssets(t)
	handler := newHandler(assets)

	for _, name := range publicAssets {
		if !strings.HasSuffix(name, ".js") {
			continue
		}
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/"+name, nil))
			// type="module" のスクリプトは JavaScript の MIME タイプでないと実行されない
			if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/javascript") {
				t.Errorf("Content-Type = %q, want text/javascript", got)
			}

			base := &url.URL{Path: "/" + name}
			for _, match := range moduleImport.FindAllStringSubmatch(rec.Body.String(), -1) {
				path := base.ResolveReference(&url.URL{Path: match[1]}).Path
				rec := httptest.NewRecorder()
				handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
				if rec.Code != http.StatusOK {
					t.Errorf("%s imports %q, but GET %s returned %d", name, match[1], path, rec.Code)
				}
			}
		})
	}
}
