// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"crypto/sha256"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"sync"
	"testing"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/golang-jwt/jwt/v5"
	"github.com/opencloud-eu/reva/v3/internal/http/services/datagateway"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp/datatx/manager/tus"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
)

func TestExclusiveTUSHTTPResume(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "tus-http"}
	ids, err := c.InitiateUpload(ctx, dest, 6, map[string]string{"if-none-match": "*", "providerID": "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	id := ids["tus"]
	session, err := store.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	expectedID := session.NodeID()
	makeHandler := func(c upload.Coordinator) http.Handler {
		tx, err := tus.New(nil, nil, nil, &log)
		if err != nil {
			t.Fatal(err)
		}
		h, err := tx.Handler(c, f)
		if err != nil {
			t.Fatal(err)
		}
		return h
	}
	// Reconstruct the receiver while keeping the test HTTP endpoint fixed.
	// Only one receiver is active at a time; no concurrent replacement.
	receiver := makeHandler(c)
	var receiverMu sync.RWMutex
	storageServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receiverMu.RLock()
		defer receiverMu.RUnlock()
		receiver.ServeHTTP(w, r)
	}))
	defer storageServer.Close()
	secret := "synthetic-tus-fixture-only"
	gateway, err := datagateway.New(map[string]interface{}{"transfer_shared_secret": secret, "timeout": 5}, &log)
	if err != nil {
		t.Fatal(err)
	}
	defer gateway.Close()
	server := httptest.NewServer(gateway.Handler())
	defer server.Close()
	client := server.Client()
	client.Timeout = 10 * time.Second
	claims := jwt.MapClaims{"scope": "tus-upload", "target": storageServer.URL + "/" + id, "aud": []string{"reva"}, "iat": time.Now().Add(-time.Second).Unix(), "exp": time.Now().Add(time.Minute).Unix()}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, credential string, offset int, body []byte) (int, http.Header) {
		t.Helper()
		req, err := http.NewRequest(method, server.URL+"/transfer", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set(datagateway.TokenTransportHeader, credential)
		req.Header.Set("Tus-Resumable", "1.0.0")
		if method == http.MethodPatch {
			req.Header.Set("Upload-Offset", strconv.Itoa(offset))
			req.Header.Set("Content-Type", "application/offset+octet-stream")
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if _, err := io.Copy(io.Discard, resp.Body); err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, resp.Header
	}
	checkOffset := func(want string) {
		t.Helper()
		status, h := request(http.MethodHead, token, 0, nil)
		if status != 200 || h.Get("Upload-Offset") != want || h.Get("Upload-Length") != "6" {
			t.Fatalf("HEAD status=%d offset=%q length=%q", status, h.Get("Upload-Offset"), h.Get("Upload-Length"))
		}
	}
	checkOffset("0")
	if status, _ := request(http.MethodPatch, "invalid", 0, []byte("abc")); status != 403 {
		t.Fatalf("invalid token status=%d", status)
	}
	checkOffset("0")
	if status, h := request(http.MethodPatch, token, 0, []byte("abc")); status != 204 || h.Get("Upload-Offset") != "3" {
		t.Fatalf("first PATCH status=%d offset=%q", status, h.Get("Upload-Offset"))
	}
	checkOffset("3")
	// New coordinator and store instance recover the staged bytes.
	replacement := makeHandler(upload.NewCoordinator(f, upload.NewFileStore(dir, upload.TokenOptions{}, &log), "", nil))
	receiverMu.Lock()
	receiver = replacement
	receiverMu.Unlock()
	checkOffset("3")
	if status, _ := request(http.MethodPatch, token, 0, []byte("abc")); status != 409 {
		t.Fatalf("stale offset status=%d", status)
	}
	checkOffset("3")
	if status, _ := request(http.MethodPatch, token, 3, []byte("defg")); status != 413 {
		t.Fatalf("oversized chunk status=%d", status)
	}
	checkOffset("3")
	if status, h := request(http.MethodPatch, token, 3, []byte("def")); status != 204 || h.Get("Upload-Offset") != "6" {
		t.Fatalf("final PATCH status=%d offset=%q", status, h.Get("Upload-Offset"))
	}
	got, hash := readExclusiveFixture(t, ctx, f, space, "tus-http")
	if got != expectedID || hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("resumed file mismatch")
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("session residue %d %v", len(entries), err)
	}
	if status, _ := request(http.MethodPatch, token, 3, []byte("def")); status >= 200 && status < 300 {
		t.Fatal("completed session replay admitted")
	}
	got, hash = readExclusiveFixture(t, ctx, f, space, "tus-http")
	if got != expectedID || hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("replay changed file")
	}
}
