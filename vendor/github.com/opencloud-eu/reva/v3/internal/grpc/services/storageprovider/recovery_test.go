// SPDX-License-Identifier: Apache-2.0
package storageprovider

import (
	"context"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	authinterceptor "github.com/opencloud-eu/reva/v3/internal/grpc/interceptors/auth"
	readonlyinterceptor "github.com/opencloud-eu/reva/v3/internal/grpc/interceptors/readonly"
	tokeninterceptor "github.com/opencloud-eu/reva/v3/internal/grpc/interceptors/token"
	"github.com/opencloud-eu/reva/v3/pkg/auth/scope"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/uploadrecovery"
	jwtmanager "github.com/opencloud-eu/reva/v3/pkg/token/manager/jwt"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"go.opentelemetry.io/otel/trace/noop"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type recoveryCoordinator struct {
	upload.Coordinator
	calls atomic.Int32
}

func (c *recoveryCoordinator) InspectExclusiveRecovery(ctx context.Context, req upload.RecoveryRequest) (upload.RecoveryObservation, error) {
	c.calls.Add(1)
	u, _ := ctxpkg.ContextGetUser(ctx)
	if u.GetId().GetOpaqueId() != "fixture" || u.GetId().GetTenantId() != "tenant-a" {
		return upload.RecoveryObservation{}, uploadrecovery.Denied()
	}
	return upload.RecoveryObservation{SessionID: req.SessionID, Resource: &provider.ResourceId{StorageId: "provider", SpaceId: "space", OpaqueId: "new-resource"}, Size: req.Size, Offset: req.Offset, PrefixSHA256: req.PrefixSHA256, Expires: time.Now().Add(time.Minute)}, nil
}
func rpcFixtureRequest() *provider.InitiateFileUploadRequest {
	o := &types.Opaque{Map: map[string]*types.OpaqueEntry{}}
	for k, v := range map[string]string{uploadrecovery.SessionKey: "27b75dcc-8026-42a3-8835-faf9fc3aeb4e", uploadrecovery.SourceKey: strings.Repeat("a", 64), uploadrecovery.LengthKey: "6", uploadrecovery.OffsetKey: "3", uploadrecovery.PrefixKey: strings.Repeat("b", 64)} {
		o.Map[k] = &types.OpaqueEntry{Decoder: "plain", Value: []byte(v)}
	}
	return &provider.InitiateFileUploadRequest{Ref: &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "provider", SpaceId: "space", OpaqueId: "parent"}, Path: "./fixture.txt"}, Options: &provider.InitiateFileUploadRequest_IfNotExist{IfNotExist: true}, Opaque: o}
}
func TestRecoveryProviderRPCJWTBoundary(t *testing.T) {
	configMap := map[string]interface{}{"secret": "synthetic-recovery-auth-fixture", "expires": int64(300)}
	mint, e := jwtmanager.New(configMap)
	if e != nil {
		t.Fatal(e)
	}
	authn, e := authinterceptor.NewUnary(map[string]interface{}{"token_manager": "jwt", "token_managers": map[string]map[string]interface{}{"jwt": configMap}}, []string{"/cs3.gateway.v1beta1.GatewayAPI"}, noop.NewTracerProvider())
	if e != nil {
		t.Fatal(e)
	}
	readOnly, _, e := readonlyinterceptor.NewUnary(nil)
	if e != nil {
		t.Fatal(e)
	}
	scopes, e := scope.AddOwnerScope(nil)
	if e != nil {
		t.Fatal(e)
	}
	tokenFor := func(tenant string) string {
		t.Helper()
		token, e := mint.MintToken(context.Background(), &user.User{Id: &user.UserId{OpaqueId: "fixture", Idp: "fixture-idp", TenantId: tenant, Type: user.UserType_USER_TYPE_PRIMARY}}, scopes)
		if e != nil {
			t.Fatal(e)
		}
		return token
	}
	bearer := tokenFor("tenant-a")
	for _, mode := range []string{"qualified", "legacy", "readonly"} {
		t.Run(mode, func(t *testing.T) {
			c := &recoveryCoordinator{}
			s := &Service{conf: &config{MountID: "provider"}, Coordinator: c}
			interceptors := []grpc.UnaryServerInterceptor{tokeninterceptor.NewUnary(), authn}
			if mode == "readonly" {
				interceptors = append(interceptors, readOnly)
			}
			server := grpc.NewServer(grpc.ChainUnaryInterceptor(interceptors...))
			if mode == "legacy" {
				provider.RegisterProviderAPIServer(server, s)
			} else {
				s.Register(server)
			}
			listener, e := net.Listen("tcp", "127.0.0.1:0")
			if e != nil {
				t.Fatal(e)
			}
			go server.Serve(listener)
			defer server.Stop()
			conn, e := grpc.NewClient(listener.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
			if e != nil {
				t.Fatal(e)
			}
			defer conn.Close()
			client := uploadrecovery.NewProviderClient(conn)
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			call := func(ctx context.Context, credentials ...string) (*provider.InitiateFileUploadResponse, error) {
				md := metadata.MD{ctxpkg.TokenHeader: credentials}
				return client.Inspect(metadata.NewOutgoingContext(ctx, md), rpcFixtureRequest())
			}
			if mode == "legacy" {
				if _, e = call(ctx, bearer); status.Code(e) != codes.Unimplemented || c.calls.Load() != 0 {
					t.Fatal("legacy peer invoked", e)
				}
				return
			}
			if _, e = call(ctx); status.Code(e) != codes.Unauthenticated {
				t.Fatal("missing token admitted", e)
			}
			if _, e = call(ctx, "invalid"); status.Code(e) != codes.PermissionDenied {
				t.Fatal("invalid token admitted", e)
			}
			if mode == "readonly" {
				res, e := call(ctx, bearer)
				if c.calls.Load() != 0 || e != nil && status.Code(e) != codes.PermissionDenied || e == nil && res.GetStatus().GetCode() == 0 {
					t.Fatal("readonly bypass", e)
				}
				return
			}
			if _, e = call(ctx, bearer, bearer); status.Code(e) != codes.PermissionDenied || c.calls.Load() != 0 {
				t.Fatal("duplicate credential admitted", e)
			}
			if _, e = call(ctx, tokenFor("tenant-b")); status.Code(e) != codes.PermissionDenied || c.calls.Load() != 1 {
				t.Fatal("wrong tenant admitted", e)
			}
			res, e := call(ctx, bearer)
			if e != nil {
				t.Fatal(e)
			}
			req := rpcFixtureRequest()
			p, e := uploadrecovery.Decode(req)
			if e != nil {
				t.Fatal(e)
			}
			if got, e := uploadrecovery.CheckResponse(res, p, req.Ref.ResourceId, time.Now()); e != nil || got.Resource != "new-resource" || c.calls.Load() != 2 {
				t.Fatal("observation failed", e)
			}
		})
	}
}
