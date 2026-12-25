// SPDX-License-Identifier: Apache-2.0
package gateway

import (
	"context"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	registry "github.com/cs3org/go-cs3apis/cs3/storage/registry/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	authinterceptor "github.com/opencloud-eu/reva/v3/internal/grpc/interceptors/auth"
	tokeninterceptor "github.com/opencloud-eu/reva/v3/internal/grpc/interceptors/token"
	"github.com/opencloud-eu/reva/v3/pkg/auth/scope"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/uploadrecovery"
	jwtmanager "github.com/opencloud-eu/reva/v3/pkg/token/manager/jwt"
	"go.opentelemetry.io/otel/trace/noop"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type recoveryRegistry struct {
	registry.UnimplementedRegistryAPIServer
	target string
	mode   atomic.Value
	calls  atomic.Int32
}

func (r *recoveryRegistry) ListStorageProviders(ctx context.Context, req *registry.ListStorageProvidersRequest) (*registry.ListStorageProvidersResponse, error) {
	r.calls.Add(1)
	if !uploadrecovery.AuthenticatedOwner(ctx) {
		return nil, uploadrecovery.Denied()
	}
	if req.GetOpaque() == nil {
		return nil, status.Error(codes.InvalidArgument, "missing registry filters")
	}
	mode, _ := r.mode.Load().(string)
	p := &registry.ProviderInfo{ProviderId: "provider", Address: r.target}
	response := &registry.ListStorageProvidersResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}, Providers: []*registry.ProviderInfo{p}}
	switch mode {
	case "empty":
		response.Providers = []*registry.ProviderInfo{}
	case "multiple":
		response.Providers = append(response.Providers, p)
	case "wrong":
		p.ProviderId = "other"
	case "missing-status":
		response.Status = nil
	}
	return response, nil
}

type recoveryPeer struct {
	provider.UnimplementedProviderAPIServer
	calls, legacyCalls atomic.Int32
	mode               atomic.Value
}

func (p *recoveryPeer) InitiateFileUpload(context.Context, *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error) {
	p.legacyCalls.Add(1)
	return nil, status.Error(codes.Internal, "legacy method must never be called")
}
func (p *recoveryPeer) InspectRecovery(ctx context.Context, req *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error) {
	if !uploadrecovery.AuthenticatedOwner(ctx) {
		return nil, uploadrecovery.Denied()
	}
	p.calls.Add(1)
	parsed, e := uploadrecovery.Decode(req)
	if e != nil {
		return nil, e
	}
	res := uploadrecovery.Encode(parsed, uploadrecovery.Observation{Resource: "new-resource", Expires: time.Now().Add(time.Minute).Unix()})
	mode, _ := p.mode.Load().(string)
	switch mode {
	case "unexpected-capability":
		res.Protocols = []*provider.FileUploadProtocol{{Protocol: "tus", UploadEndpoint: "https://foreign.invalid/"}}
	case "wrong-offset":
		res.Opaque.Map[uploadrecovery.OffsetKey].Value = []byte("4")
	case "denied":
		return nil, status.Error(codes.PermissionDenied, "private fixture detail")
	}
	return res, nil
}
func recoveryRequest() *provider.InitiateFileUploadRequest {
	opaque := &types.Opaque{Map: map[string]*types.OpaqueEntry{}}
	for k, v := range map[string]string{uploadrecovery.SessionKey: "27b75dcc-8026-42a3-8835-faf9fc3aeb4e", uploadrecovery.SourceKey: strings.Repeat("a", 64), uploadrecovery.LengthKey: "6", uploadrecovery.OffsetKey: "3", uploadrecovery.PrefixKey: strings.Repeat("b", 64)} {
		opaque.Map[k] = &types.OpaqueEntry{Decoder: "plain", Value: []byte(v)}
	}
	return &provider.InitiateFileUploadRequest{Ref: &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "provider", SpaceId: "space", OpaqueId: "parent"}, Path: "./fixture.txt"}, Options: &provider.InitiateFileUploadRequest_IfNotExist{IfNotExist: true}, Opaque: opaque}
}
func TestGatewayRecoveryRoutesAuthenticatedRPC(t *testing.T) {
	cfg := map[string]interface{}{"secret": "synthetic-recovery-gateway-fixture", "expires": int64(300)}
	mint, e := jwtmanager.New(cfg)
	if e != nil {
		t.Fatal(e)
	}
	authn, e := authinterceptor.NewUnary(map[string]interface{}{"token_manager": "jwt", "token_managers": map[string]map[string]interface{}{"jwt": cfg}}, []string{"/cs3.gateway.v1beta1.GatewayAPI"}, noop.NewTracerProvider())
	if e != nil {
		t.Fatal(e)
	}
	scopes, e := scope.AddOwnerScope(nil)
	if e != nil {
		t.Fatal(e)
	}
	bearer, e := mint.MintToken(context.Background(), &user.User{Id: &user.UserId{OpaqueId: "fixture", Type: user.UserType_USER_TYPE_PRIMARY}}, scopes)
	if e != nil {
		t.Fatal(e)
	}
	start := func(register func(*grpc.Server)) string {
		t.Helper()
		srv := grpc.NewServer(grpc.ChainUnaryInterceptor(tokeninterceptor.NewUnary(), authn))
		register(srv)
		listener, e := net.Listen("tcp", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		go srv.Serve(listener)
		t.Cleanup(srv.Stop)
		target := "dns:///" + listener.Addr().String()
		// The pool caches selectors by address for the process lifetime.
		// Remove test-only entries before an OS-reused port can address
		// a different fixture in the next repetition.
		t.Cleanup(func() {
			pool.RemoveSelector("DriveProviderRecoveryV1" + target)
			pool.RemoveSelector("StorageRegistrySelector" + target)
		})
		return target
	}
	peer := &recoveryPeer{}
	target := start(func(s *grpc.Server) {
		provider.RegisterProviderAPIServer(s, peer)
		uploadrecovery.Register(s, uploadrecovery.ProviderService, peer)
	})
	oldPeer := &recoveryPeer{}
	oldTarget := start(func(s *grpc.Server) { provider.RegisterProviderAPIServer(s, oldPeer) })
	reg := &recoveryRegistry{target: target}
	reg.mode.Store("")
	legacyReg := &recoveryRegistry{target: oldTarget}
	legacyReg.mode.Store("")
	gatewayFor := func(r *recoveryRegistry) uploadrecovery.Client {
		t.Helper()
		registryTarget := start(func(s *grpc.Server) { registry.RegisterRegistryAPIServer(s, r) })
		gatewayTarget := start(func(server *grpc.Server) {
			(&svc{c: &config{StorageRegistryEndpoint: registryTarget}}).Register(server)
		})
		conn, e := grpc.NewClient(gatewayTarget, grpc.WithTransportCredentials(insecure.NewCredentials()))
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() { conn.Close() })
		return uploadrecovery.NewGatewayClient(conn)
	}
	c := gatewayFor(reg)
	old := gatewayFor(legacyReg)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	authenticated := metadata.NewOutgoingContext(ctx, metadata.Pairs(ctxpkg.TokenHeader, bearer))
	if _, e = c.Inspect(ctx, recoveryRequest()); status.Code(e) != codes.Unauthenticated || reg.calls.Load() != 0 {
		t.Fatal("anonymous request dispatched", e)
	}
	req := recoveryRequest()
	parsed, e := uploadrecovery.Decode(req)
	if e != nil {
		t.Fatal(e)
	}
	res, e := c.Inspect(authenticated, req)
	if e != nil {
		t.Fatal(e)
	}
	if obs, e := uploadrecovery.CheckResponse(res, parsed, req.Ref.ResourceId, time.Now()); e != nil || obs.Resource != "new-resource" || peer.calls.Load() != 1 {
		t.Fatal("bad routed observation", e)
	}
	for _, mode := range []string{"empty", "multiple", "wrong", "missing-status"} {
		reg.mode.Store(mode)
		if _, e = c.Inspect(authenticated, recoveryRequest()); status.Code(e) != codes.Unavailable || peer.calls.Load() != 1 {
			t.Fatal("bad registry response dispatched", mode, e)
		}
	}
	reg.mode.Store("")
	for _, mode := range []string{"unexpected-capability", "wrong-offset", "denied"} {
		peer.mode.Store(mode)
		if res, e = c.Inspect(authenticated, recoveryRequest()); e == nil || res != nil || strings.Contains(e.Error(), "private fixture detail") {
			t.Fatal("bad provider response escaped", mode, e)
		}
	}
	if _, e = old.Inspect(authenticated, recoveryRequest()); status.Code(e) != codes.Unimplemented || oldPeer.legacyCalls.Load() != 0 || peer.legacyCalls.Load() != 0 {
		t.Fatalf("legacy initiation fallback: %v (registry calls=%d old peer calls=%d legacy calls=%d)", e, legacyReg.calls.Load(), oldPeer.calls.Load(), oldPeer.legacyCalls.Load())
	}
}
