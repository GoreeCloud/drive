// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/go-chi/chi/v5"
	"github.com/gofrs/flock"
	"github.com/golang-jwt/jwt/v5"
	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/pkg/shared"
	"github.com/opencloud-eu/opencloud/services/graph/mocks"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/config/defaults"
	identitymocks "github.com/opencloud-eu/opencloud/services/graph/pkg/identity/mocks"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/metrics"
	graph "github.com/opencloud-eu/opencloud/services/graph/pkg/service/v0"
	"github.com/opencloud-eu/reva/v3/internal/grpc/services/storageprovider"
	"github.com/opencloud-eu/reva/v3/internal/http/services/datagateway"
	"github.com/opencloud-eu/reva/v3/internal/http/services/owncloud/ocdav"
	davconfig "github.com/opencloud-eu/reva/v3/internal/http/services/owncloud/ocdav/config"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/events"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp/datatx/manager/spaces"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp/datatx/manager/tus"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"github.com/opencloud-eu/reva/v3/pkg/storage/fs/registry"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
)

// The Graph handler, storage-provider service, persisted coordinator, TUS
// handler, data gateway and filesystem are real. The account context and
// gateway dispatch/signing bridge are synthetic: no external service,
// registry, key or account is contacted.
type graphTusBridge struct {
	gateway.GatewayAPIClient
	provider                            *storageprovider.Service
	origin, secret, space, readEndpoint string
}

func (b graphTusBridge) InitiateFileUpload(ctx context.Context, req *provider.InitiateFileUploadRequest, _ ...grpc.CallOption) (*gateway.InitiateFileUploadResponse, error) {
	if req.GetRef().GetResourceId().GetStorageId() != "fixture" || req.GetRef().GetResourceId().GetSpaceId() != b.space {
		return nil, fmt.Errorf("fixture bridge refused foreign scope")
	}
	// The existing gateway normalizes a root reference this way.
	if req.Ref.ResourceId.OpaqueId == "" {
		req.Ref.ResourceId.OpaqueId = b.space
	}
	res, err := b.provider.InitiateFileUpload(ctx, req)
	if err != nil {
		return nil, err
	}
	out := &gateway.InitiateFileUploadResponse{Status: res.GetStatus(), Opaque: res.GetOpaque()}
	if res.GetStatus().GetCode() != rpc.Code_CODE_OK {
		return out, nil
	}
	for _, p := range res.GetProtocols() {
		claims := jwt.MapClaims{"scope": map[string]string{"simple": "simple-upload", "tus": "tus-upload"}[p.GetProtocol()], "target": p.GetUploadEndpoint(), "aud": []string{"reva"}, "iat": time.Now().Add(-time.Second).Unix(), "exp": time.Now().Add(time.Minute).Unix()}
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(b.secret))
		if err != nil {
			return nil, err
		}
		out.Protocols = append(out.Protocols, &gateway.FileUploadProtocol{Protocol: p.GetProtocol(), UploadEndpoint: b.origin + "/data", Token: token})
	}
	return out, nil
}

// The fixture dispatches real provider RPC implementations in-process and
// signs the returned download endpoint with the production signing helper.
func (b graphTusBridge) Stat(ctx context.Context, req *provider.StatRequest, _ ...grpc.CallOption) (*provider.StatResponse, error) {
	if _, ok := ctxpkg.ContextGetUser(ctx); !ok {
		return &provider.StatResponse{Status: &rpc.Status{Code: rpc.Code_CODE_UNAUTHENTICATED}}, nil
	}
	if req.GetRef().GetResourceId().GetStorageId() != "fixture" || req.GetRef().GetResourceId().GetSpaceId() != b.space {
		return &provider.StatResponse{Status: &rpc.Status{Code: rpc.Code_CODE_NOT_FOUND}}, nil
	}
	return b.provider.Stat(ctx, req)
}
func (b graphTusBridge) InitiateFileDownload(ctx context.Context, req *provider.InitiateFileDownloadRequest, _ ...grpc.CallOption) (*gateway.InitiateFileDownloadResponse, error) {
	if _, ok := ctxpkg.ContextGetUser(ctx); !ok {
		return &gateway.InitiateFileDownloadResponse{Status: &rpc.Status{Code: rpc.Code_CODE_UNAUTHENTICATED}}, nil
	}
	if req.GetRef().GetResourceId().GetStorageId() != "fixture" || req.GetRef().GetResourceId().GetSpaceId() != b.space {
		return &gateway.InitiateFileDownloadResponse{Status: &rpc.Status{Code: rpc.Code_CODE_NOT_FOUND}}, nil
	}
	res, err := b.provider.InitiateFileDownload(ctx, req)
	if err != nil {
		return nil, err
	}
	out := &gateway.InitiateFileDownloadResponse{Status: res.GetStatus()}
	for _, p := range res.GetProtocols() {
		token, err := rhttp.SignTransfer(p.GetDownloadEndpoint(), rhttp.TransferRead, b.secret, time.Now().Add(time.Minute))
		if err != nil {
			return nil, err
		}
		out.Protocols = append(out.Protocols, &gateway.FileDownloadProtocol{Protocol: p.GetProtocol(), DownloadEndpoint: b.readEndpoint, Token: token})
	}
	return out, nil
}

type graphTusSelector struct{ client gateway.GatewayAPIClient }

func (s graphTusSelector) Next(...pool.Option) (gateway.GatewayAPIClient, error) {
	return s.client, nil
}

func TestExclusiveGraphTUSStorageLifecycle(t *testing.T) {
	ctx, fs, space, permissions := exclusiveFixture(t)
	user := ctxpkg.ContextMustGetUser(ctx)
	dir := t.TempDir()
	logger := zerolog.Nop()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &logger)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	makeReceiver := func(c upload.Coordinator) http.Handler {
		tx, err := tus.New(nil, nil, nil, &logger)
		if err != nil {
			t.Fatal(err)
		}
		h, err := tx.Handler(c, fs)
		if err != nil {
			t.Fatal(err)
		}
		return h
	}
	receiver := makeReceiver(upload.NewCoordinator(fs, store, "", nil))
	readManager, err := spaces.New(nil, nil, nil, &logger)
	if err != nil {
		t.Fatal(err)
	}
	readHandler, err := readManager.Handler(upload.NewCoordinator(fs, store, "", nil), fs)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.RWMutex
	storageServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.RLock()
		defer mu.RUnlock()
		if strings.HasPrefix(r.URL.Path, "/spaces/") {
			// Fixture-only provider user context, not production auth middleware.
			// The real driver still evaluates its permission decision.
			http.StripPrefix("/spaces", readHandler).ServeHTTP(w, r.WithContext(ctxpkg.ContextSetUser(r.Context(), user)))
			return
		}
		// Match the imported dataprovider's protocol-prefix dispatch.
		// The TUS manager expects the remaining session path, not /tus/id.
		if !strings.HasPrefix(r.URL.Path, "/tus/") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		http.StripPrefix("/tus", receiver).ServeHTTP(w, r)
	}))
	defer storageServer.Close()
	const driverName = "gc-test-exclusive-graph-tus"
	if _, exists := registry.NewFuncs[driverName]; exists {
		t.Fatal("fixture registry collision")
	}
	registry.Register(driverName, func(map[string]interface{}, events.Stream, *zerolog.Logger) (storage.FS, error) { return fs, nil })
	defer delete(registry.NewFuncs, driverName)
	// New uses the actual CS3 service's initiation and metadata propagation.
	// No events endpoint is supplied and the registered fixture driver uses
	// only the already-created test directory.
	svc, err := storageprovider.New(map[string]interface{}{
		"driver": driverName, "drivers": map[string]interface{}{driverName: map[string]interface{}{}},
		"mount_id": "fixture", "data_server_url": storageServer.URL, "upload_directory": dir, "upload_expiration": 3600,
	}, nil, &logger)
	if err != nil {
		t.Fatal(err)
	}
	providerService, ok := svc.(*storageprovider.Service)
	if !ok {
		t.Fatal("unexpected provider")
	}
	// Fixture owns fs shutdown; do not close it a second time via service.
	const secret = "synthetic-graph-tus-fixture-only"
	transfer, err := datagateway.New(map[string]interface{}{"transfer_shared_secret": secret, "timeout": 5}, &logger)
	if err != nil {
		t.Fatal(err)
	}
	defer transfer.Close()
	readGateway := httptest.NewServer(transfer.Handler())
	defer readGateway.Close()
	router := chi.NewRouter()
	server := httptest.NewTLSServer(router)
	defer server.Close()
	client := server.Client()
	client.Timeout = 10 * time.Second
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	cfg := defaults.FullDefaultConfig()
	cfg.Identity.LDAP.CACert = ""
	cfg.TokenManager.JWTSecret = "synthetic-graph-only"
	cfg.Commons = &shared.Commons{}
	cfg.GRPCClientTLS = &shared.GRPCClientTLS{}
	cfg.Spaces.WebDavBase = server.URL
	gl := log.NewLogger()
	m, err := metrics.New(prometheus.NewRegistry(), &gl, func([]string) (string, string) { return "", "" })
	if err != nil {
		t.Fatal(err)
	}
	bridge := graphTusBridge{provider: providerService, origin: server.URL, secret: secret, space: space, readEndpoint: readGateway.URL}
	graphService, err := graph.NewService(graph.Config(cfg), graph.Logger(gl), graph.Metrics(m),
		graph.WithGatewaySelector(graphTusSelector{bridge}),
		graph.EventsPublisher(&mocks.Publisher{}), graph.WithIdentityBackend(&identitymocks.Backend{}))
	if err != nil {
		t.Fatal(err)
	}
	router.Post("/graph/v1.0/drives/{driveID}/items/{driveItemID}/createUploadSession", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer fixture-user" {
			r = r.WithContext(ctxpkg.ContextSetUser(r.Context(), user))
		}
		graphService.CreateUploadSession(w, r)
	})
	router.Handle("/data/*", transfer.Handler())
	dav, err := ocdav.NewWith(&davconfig.Config{Timeout: 5, PublicURL: server.URL}, nil, &logger, graphTusSelector{bridge})
	if err != nil {
		t.Fatal(err)
	}
	defer dav.Close()
	router.Handle("/dav/spaces/*", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer fixture-user" {
			w.WriteHeader(401)
			return
		}
		dav.Handler().ServeHTTP(w, r.WithContext(ctxpkg.ContextSetUser(r.Context(), user)))
	}))
	request := func(method, path string, headers map[string]string, body []byte) (int, http.Header, []byte) {
		t.Helper()
		req, err := http.NewRequest(method, server.URL+path, bytes.NewReader(body))
		if err != nil {
			t.Fatal("request construction failed")
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal("fixture HTTP request failed")
		}
		defer resp.Body.Close()
		data, err := io.ReadAll(io.LimitReader(resp.Body, 16385))
		if err != nil || len(data) > 16384 {
			t.Fatal("invalid response body")
		}
		return resp.StatusCode, resp.Header, data
	}
	sid := "fixture$" + space
	create := func(name, credential string, want int) string {
		t.Helper()
		payload, err := json.Marshal(map[string]any{"item": map[string]any{"name": name, "fileSize": 6, "@microsoft.graph.conflictBehavior": "fail"}})
		if err != nil {
			t.Fatal(err)
		}
		code, h, data := request("POST", "/graph/v1.0/drives/"+sid+"/items/"+sid+"/createUploadSession",
			map[string]string{"Authorization": credential, "Content-Type": "application/json", "If-None-Match": "*"}, payload)
		if code != want {
			t.Fatalf("initiation %s: status %d want %d", name, code, want)
		}
		if want != 200 {
			return ""
		}
		var receipt struct {
			UploadURL    string `json:"uploadUrl"`
			Protocol     string
			UploadLength int64
		}
		if json.Unmarshal(data, &receipt) != nil || receipt.Protocol != "tus" || receipt.UploadLength != 6 ||
			!strings.HasPrefix(receipt.UploadURL, "/data/") || h.Get("Cache-Control") != "no-store" {
			t.Fatal("invalid initiation receipt")
		}
		return receipt.UploadURL
	}
	patch := func(path string, offset int, body string) (int, http.Header) {
		t.Helper()
		code, h, _ := request("PATCH", path, map[string]string{"Tus-Resumable": "1.0.0", "Upload-Offset": strconv.Itoa(offset), "Content-Type": "application/offset+octet-stream"}, []byte(body))
		return code, h
	}
	head := func(path, offset string) {
		t.Helper()
		code, h, _ := request("HEAD", path, map[string]string{"Tus-Resumable": "1.0.0"}, nil)
		if code != 200 || h.Get("Upload-Offset") != offset || h.Get("Upload-Length") != "6" {
			t.Fatalf("HEAD status=%d offset=%q", code, h.Get("Upload-Offset"))
		}
	}
	empty := func() {
		t.Helper()
		if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
			t.Fatalf("unexpected session residue: %d, %v", len(entries), err)
		}
	}
	missing := func(name string) {
		t.Helper()
		ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: name}
		var notFound errtypes.NotFound
		if md, err := fs.GetMD(ctx, ref, nil, nil); md != nil || !errors.As(err, &notFound) {
			t.Fatal("expected confirmed resource absence")
		}
	}
	create("not-authenticated.txt", "Bearer incorrect", 401)
	empty()
	path := create("resume.txt", "Bearer fixture-user", 200)
	head(path, "0")
	if code, _ := patch("/data/invalid", 0, "abc"); code != 403 {
		t.Fatalf("invalid credential status=%d", code)
	}
	head(path, "0")
	code, firstReceipt := patch(path, 0, "abc")
	if code != 204 || firstReceipt.Get("Upload-Offset") != "3" {
		t.Fatalf("first PATCH %d", code)
	}
	admittedID := firstReceipt.Get("OC-FileId")
	if !strings.HasPrefix(admittedID, sid+"!") || len(admittedID) <= len(sid)+1 {
		t.Fatal("missing scoped resource receipt")
	}
	if code, _, _ := request("GET", path, map[string]string{"Tus-Resumable": "1.0.0"}, nil); code != 403 {
		t.Fatal("upload capability admitted staged read")
	}
	if code, _, _ := request("PATCH", path, map[string]string{"Tus-Resumable": "1.0.0", "Upload-Offset": "3", "Content-Type": "application/offset+octet-stream", "X-HTTP-Method-Override": "GET"}, []byte("def")); code != 403 {
		t.Fatal("method override admitted")
	}
	head(path, "3")
	missing("resume.txt")
	replacement := makeReceiver(upload.NewCoordinator(fs, upload.NewFileStore(dir, upload.TokenOptions{}, &logger), "", nil))
	mu.Lock()
	receiver = replacement
	mu.Unlock()
	head(path, "3")
	if code, _ := patch(path, 0, "abc"); code != 409 {
		t.Fatalf("stale offset status=%d", code)
	}
	if code, _ := patch(path, 3, "defg"); code != 413 {
		t.Fatalf("oversized PATCH status=%d", code)
	}
	head(path, "3")
	code, finalReceipt := patch(path, 3, "def")
	if code != 204 || finalReceipt.Get("Upload-Offset") != "6" || finalReceipt.Get("OC-FileId") != admittedID {
		t.Fatalf("final PATCH status=%d or resource receipt mismatch", code)
	}
	id, hash := readExclusiveFixture(t, ctx, fs, space, "resume.txt")
	if admittedID != sid+"!"+id || hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("readback mismatch")
	}
	// Exercise the same DAV resource URL used by the web client, across
	// real DAV, CS3 storageprovider, signed gateway, spaces manager and blob.
	davPath := "/dav/spaces/" + admittedID
	code, _, body := request("GET", davPath, nil, nil)
	if code != 401 || len(body) != 0 {
		t.Fatal("unauthenticated read admitted")
	}
	auth := map[string]string{"Authorization": "Bearer fixture-user"}
	code, h, body := request("GET", davPath, auth, nil)
	tag := h.Get("ETag")
	if code != 200 || h.Get("OC-FileId") != admittedID || h.Get("Content-Length") != "6" || h.Get("Content-Range") != "" || tag == "" || strings.HasPrefix(tag, "W/") || sha256.Sum256(body) != sha256.Sum256([]byte("abcdef")) {
		t.Fatalf("HTTP readback identity/length/hash mismatch: status %d", code)
	}
	code, h, body = request("GET", davPath, map[string]string{"Authorization": "Bearer fixture-user", "If-Match": tag, "Range": "bytes=2-4", "If-Range": tag}, nil)
	if code != 206 || h.Get("OC-FileId") != admittedID || h.Get("ETag") != tag || h.Get("Content-Range") != "bytes 2-4/6" || string(body) != "cde" {
		t.Fatalf("HTTP range mismatch: %d", code)
	}
	code, _, body = request("GET", davPath, map[string]string{"Authorization": "Bearer fixture-user", "If-Match": "fixture-stale"}, nil)
	if code != 412 || len(body) != 0 {
		t.Fatalf("stale read status=%d", code)
	}
	code, _, body = request("GET", davPath, map[string]string{"Authorization": "Bearer fixture-user", "If-None-Match": tag}, nil)
	if code != 304 || len(body) != 0 {
		t.Fatalf("conditional read status=%d", code)
	}
	permissions.downloadDenied.Store(true)
	code, _, body = request("GET", davPath, auth, nil)
	permissions.downloadDenied.Store(false)
	if code != 403 || len(body) != 0 {
		t.Fatalf("revoked read status=%d", code)
	}
	// Issue a real provider read target then try to alter it at the data boundary.
	dl, err := bridge.InitiateFileDownload(ctx, &provider.InitiateFileDownloadRequest{Ref: &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: id}, Path: "."}})
	if err != nil || dl.GetStatus().GetCode() != rpc.Code_CODE_OK || len(dl.GetProtocols()) != 1 {
		t.Fatal("read capability unavailable")
	}
	readPath := "/data/" + dl.GetProtocols()[0].GetToken()
	for _, q := range []string{"?filename=../race.txt", "?%66ilename=other", "?filename=one&filename=two"} {
		code, _, body = request("GET", readPath+q, nil, nil)
		if code != 403 || len(body) != 0 {
			t.Fatal("unsigned download query admitted")
		}
	}
	code, h, body = request("GET", readPath, nil, nil)
	if code != 200 || h.Get("OC-FileId") != admittedID || sha256.Sum256(body) != hash {
		t.Fatal("signed download readback mismatch")
	}
	empty()
	if code, _ := patch(path, 3, "def"); code >= 200 && code < 300 {
		t.Fatal("completed replay accepted")
	}
	create("resume.txt", "Bearer fixture-user", 412)
	got, hash := readExclusiveFixture(t, ctx, fs, space, "resume.txt")
	if got != id || hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("collision/replay changed original")
	}
	empty()
	a := create("race.txt", "Bearer fixture-user", 200)
	b := create("race.txt", "Bearer fixture-user", 200)
	if code, _ := patch(a, 0, "aaaaaa"); code != 204 {
		t.Fatalf("winner status %d", code)
	}
	winner, hash := readExclusiveFixture(t, ctx, fs, space, "race.txt")
	if hash != sha256.Sum256([]byte("aaaaaa")) {
		t.Fatal("winner data mismatch")
	}
	if code, _ := patch(b, 0, "bbbbbb"); code >= 200 && code < 300 {
		t.Fatal("competing session published")
	}
	got, hash = readExclusiveFixture(t, ctx, fs, space, "race.txt")
	if got != winner || hash != sha256.Sum256([]byte("aaaaaa")) {
		t.Fatal("loser changed winner")
	}
	empty()
	denied := create("revoked.txt", "Bearer fixture-user", 200)
	if code, _ := patch(denied, 0, "abc"); code != 204 {
		t.Fatalf("first revoked PATCH status %d", code)
	}
	permissions.denied.Store(true)
	if code, _ := patch(denied, 3, "def"); code >= 200 && code < 300 {
		t.Fatal("revoked upload published")
	}
	permissions.denied.Store(false)
	missing("revoked.txt")
	empty()
	canceled := create("cancel.txt", "Bearer fixture-user", 200)
	if code, _ := patch(canceled, 0, "abc"); code != 204 {
		t.Fatalf("partial cancellation fixture: %d", code)
	}
	sessions, err := store.List(ctx)
	if err != nil || len(sessions) != 1 {
		t.Fatal("expected one staging session")
	}
	staged := sessions[0]
	lock := flock.New(staged.BinPath(), flock.SetFlag(os.O_RDWR))
	locked, err := lock.TryLock()
	if err != nil || !locked {
		t.Fatal("fixture disk lock unavailable")
	}
	code, _, _ = request("DELETE", canceled, map[string]string{"Tus-Resumable": "1.0.0"}, nil)
	if err := lock.Unlock(); err != nil {
		t.Fatal(err)
	}
	if code != 423 {
		t.Fatalf("locked cancellation status=%d", code)
	}
	head(canceled, "3")
	if code, _, _ := request("DELETE", canceled, map[string]string{"Tus-Resumable": "1.0.0"}, nil); code != 204 {
		t.Fatalf("cancel status=%d", code)
	}
	missing("cancel.txt")
	empty()
	if code, _, _ := request("DELETE", canceled, map[string]string{"Tus-Resumable": "1.0.0"}, nil); code != 404 {
		t.Fatalf("cancel replay status=%d", code)
	}
	if code, _ := patch(canceled, 3, "def"); code != 404 {
		t.Fatalf("canceled PATCH status=%d", code)
	}
	if code, _, _ := request("DELETE", path, map[string]string{"Tus-Resumable": "1.0.0"}, nil); code != 404 {
		t.Fatalf("published cancellation status=%d", code)
	}
	got, hash = readExclusiveFixture(t, ctx, fs, space, "resume.txt")
	if got != id || hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("published data changed on cancellation")
	}
	first := create("cancel-race.txt", "Bearer fixture-user", 200)
	second := create("cancel-race.txt", "Bearer fixture-user", 200)
	if code, _ := patch(second, 0, "bbb"); code != 204 {
		t.Fatal("second session staging failed")
	}
	if code, _ := patch(first, 0, "aaaaaa"); code != 204 {
		t.Fatal("first session publication failed")
	}
	raceID, raceHash := readExclusiveFixture(t, ctx, fs, space, "cancel-race.txt")
	if code, _, _ := request("DELETE", second, map[string]string{"Tus-Resumable": "1.0.0"}, nil); code != 204 {
		t.Fatalf("competing cancellation status=%d", code)
	}
	got, hash = readExclusiveFixture(t, ctx, fs, space, "cancel-race.txt")
	if got != raceID || hash != raceHash || hash != sha256.Sum256([]byte("aaaaaa")) {
		t.Fatal("cancellation modified winner")
	}
	empty()
	expired := create("expired.txt", "Bearer fixture-user", 200)
	if code, _ := patch(expired, 0, "abc"); code != 204 {
		t.Fatal("expiry fixture staging failed")
	}
	sessions, err = store.List(ctx)
	if err != nil || len(sessions) != 1 {
		t.Fatal("expected persisted expiry fixture")
	}
	staged = sessions[0]
	if !staged.Expires().After(time.Now()) {
		t.Fatal("provider expiry absent")
	}
	// Set an elapsed persisted deadline deterministically while keeping the
	// signed transport capability valid, then reconstruct the receiver.
	staged.SetMetadata("expires", "1")
	if err := staged.Persist(ctx); err != nil {
		t.Fatal(err)
	}
	replacement = makeReceiver(upload.NewCoordinator(fs, upload.NewFileStore(dir, upload.TokenOptions{}, &logger), "", nil))
	mu.Lock()
	receiver = replacement
	mu.Unlock()
	for _, method := range []string{"HEAD", "PATCH", "DELETE"} {
		headers := map[string]string{"Tus-Resumable": "1.0.0"}
		var body []byte
		if method == "PATCH" {
			headers["Upload-Offset"] = "3"
			headers["Content-Type"] = "application/offset+octet-stream"
			body = []byte("def")
		}
		if code, _, _ := request(method, expired, headers, body); code != 410 {
			t.Fatalf("expired %s status=%d", method, code)
		}
	}
	missing("expired.txt")
	if b, err := os.ReadFile(staged.BinPath()); err != nil || string(b) != "abc" {
		t.Fatal("expired staged data changed")
	}
	// No automatic garbage collection: fixture cleanup is owned by t.TempDir.
}
