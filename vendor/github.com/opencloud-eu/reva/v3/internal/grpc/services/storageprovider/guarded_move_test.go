// SPDX-License-Identifier: Apache-2.0
package storageprovider

import (
	"context"
	"net"
	"strings"
	"testing"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/auth/scope"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/guardedmove"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"path/filepath"
)

func guardedFixture() *provider.MoveRequest {
	id := &provider.ResourceId{StorageId: "fixture", SpaceId: "space", OpaqueId: "parent"}
	return &provider.MoveRequest{Source: &provider.Reference{ResourceId: id, Path: "./old.md"}, Destination: &provider.Reference{ResourceId: proto.Clone(id).(*provider.ResourceId), Path: "./new.md"}, Opaque: &types.Opaque{Map: map[string]*types.OpaqueEntry{
		guardedmove.SourceIDKey: {Decoder: "plain", Value: []byte("file")},
		guardedmove.ETagKey:     {Decoder: "plain", Value: []byte("\"fresh\"")},
		guardedmove.SHA256Key:   {Decoder: "plain", Value: []byte(strings.Repeat("a", 64))},
	}}}
}
func guardedOwner(t *testing.T) context.Context {
	t.Helper()
	scopes, err := scope.AddOwnerScope(nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(ctxpkg.TokenHeader, "fixture"))
	ctx = ctxpkg.ContextSetToken(ctx, "fixture")
	ctx = ctxpkg.ContextSetUser(ctx, &user.User{Id: &user.UserId{OpaqueId: "fixture", Type: user.UserType_USER_TYPE_PRIMARY}})
	return ctxpkg.ContextSetScopes(ctx, scopes)
}

type ordinaryMoveSpy struct {
	storage.FS
	ordinary int
}

func (f *ordinaryMoveSpy) Move(context.Context, *provider.Reference, *provider.Reference) (*storage.MoveResult, error) {
	f.ordinary++
	return nil, nil
}

type guardedMoveSpy struct {
	*ordinaryMoveSpy
	calls        int
	condition    storage.GuardedMoveCondition
	err          error
	wrongReceipt bool
}

func (f *guardedMoveSpy) GuardedFileMove(_ context.Context, a, b *provider.Reference, c storage.GuardedMoveCondition) (storage.GuardedMoveReceipt, error) {
	f.calls++
	f.condition = c
	if a.Path != "./old.md" || b.Path != "./new.md" {
		return storage.GuardedMoveReceipt{}, errtypes.Aborted("fixture")
	}
	id := c.SourceID
	if f.wrongReceipt {
		id = "different"
	}
	return storage.GuardedMoveReceipt{SourceID: id, ETag: "\"next\"", SHA256: c.SHA256}, f.err
}
func TestGuardedMoveProviderDispatch(t *testing.T) {
	ctx := guardedOwner(t)
	for _, tc := range []struct {
		name                   string
		ctx                    context.Context
		mount                  string
		expose, capable, wrong bool
		err                    error
		want                   codes.Code
		calls                  int
	}{
		{"no-auth", context.Background(), "fixture", false, true, false, nil, codes.PermissionDenied, 0},
		{"wrong-mount", ctx, "other", false, true, false, nil, codes.PermissionDenied, 0},
		{"data-server", ctx, "fixture", true, true, false, nil, codes.PermissionDenied, 0},
		{"unsupported", ctx, "fixture", false, false, false, nil, codes.Unimplemented, 0},
		{"success", ctx, "fixture", false, true, false, nil, codes.OK, 1},
		{"stale", ctx, "fixture", false, true, false, errtypes.Aborted("fixture"), codes.FailedPrecondition, 1},
		{"collision", ctx, "fixture", false, true, false, errtypes.AlreadyExists("fixture"), codes.FailedPrecondition, 1},
		{"permission", ctx, "fixture", false, true, false, errtypes.PermissionDenied("fixture"), codes.PermissionDenied, 1},
		{"missing", ctx, "fixture", false, true, false, errtypes.NotFound("fixture"), codes.PermissionDenied, 1},
		{"wrong-receipt", ctx, "fixture", false, true, true, nil, codes.DataLoss, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			old := &ordinaryMoveSpy{}
			f := &guardedMoveSpy{ordinaryMoveSpy: old, err: tc.err, wrongReceipt: tc.wrong}
			var fs storage.FS = old
			if tc.capable {
				fs = f
			}
			s := &Service{conf: &config{MountID: tc.mount, ExposeDataServer: tc.expose}, Storage: fs}
			res, err := s.GuardedFileMove(tc.ctx, guardedFixture())
			if status.Code(err) != tc.want || f.calls != tc.calls || old.ordinary != 0 {
				t.Fatalf("code=%v guarded=%d ordinary=%d", status.Code(err), f.calls, old.ordinary)
			}
			if tc.want == codes.OK {
				if f.condition != (storage.GuardedMoveCondition{SourceID: "file", IfMatch: "\"fresh\"", SHA256: strings.Repeat("a", 64)}) {
					t.Fatal("condition lost")
				}
				if _, err := guardedmove.CheckReceipt(res, f.condition); err != nil {
					t.Fatal(err)
				}
			} else if res != nil {
				t.Fatal("failure emitted receipt")
			}
		})
	}
}
func TestGuardedMoveRequestRefusal(t *testing.T) {
	ctx := guardedOwner(t)
	old := &ordinaryMoveSpy{}
	f := &guardedMoveSpy{ordinaryMoveSpy: old}
	s := &Service{conf: &config{MountID: "fixture"}, Storage: f}
	for _, mutate := range []func(*provider.MoveRequest){
		func(r *provider.MoveRequest) { delete(r.Opaque.Map, guardedmove.SHA256Key) },
		func(r *provider.MoveRequest) {
			r.Opaque.Map[guardedmove.SHA256Key].Value = []byte(strings.Repeat("A", 64))
		},
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.SHA256Key].Value = []byte("invalid") },
		func(r *provider.MoveRequest) { r.Source = nil },
		func(r *provider.MoveRequest) { r.Destination.Path = "../new.md" },
		func(r *provider.MoveRequest) { r.Destination.Path = "./OLD.MD" },
		func(r *provider.MoveRequest) { r.Destination.ResourceId.OpaqueId = "other" },
		func(r *provider.MoveRequest) { r.Destination.ResourceId.SpaceId = "other" },
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.SourceIDKey].Value = []byte("parent") },
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.ETagKey].Value = []byte("*") },
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.ETagKey].Value = []byte("W/\"fresh\"") },
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.ETagKey].Value = []byte("\"fresh\",\"other\"") },
		func(r *provider.MoveRequest) { r.Opaque.Map[guardedmove.ETagKey].Decoder = "json" },
		func(r *provider.MoveRequest) { r.Opaque.Map["extra"] = r.Opaque.Map[guardedmove.ETagKey] },
		func(r *provider.MoveRequest) { r.LockId = "unexpected" },
		func(r *provider.MoveRequest) { r.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 0x01}) },
	} {
		req := guardedFixture()
		mutate(req)
		if _, err := s.GuardedFileMove(ctx, req); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("invalid request accepted: %v", err)
		}
	}
	if f.calls != 0 || old.ordinary != 0 {
		t.Fatal("invalid request reached mutation")
	}
}
func TestGuardedMoveDistinctRPC(t *testing.T) {
	// No production auth or routing is bypassed: this is an in-memory fixture
	// which injects a synthetic authenticated actor only on its own server.
	for _, registered := range []bool{false, true} {
		old := &ordinaryMoveSpy{}
		f := &guardedMoveSpy{ordinaryMoveSpy: old}
		s := &Service{conf: &config{MountID: "fixture"}, Storage: f}
		socket := filepath.Join(t.TempDir(), "guard.sock")
		lis, err := net.Listen("unix", socket)
		if err != nil {
			t.Fatal(err)
		}
		ctx := guardedOwner(t)
		srv := grpc.NewServer(grpc.UnaryInterceptor(func(_ context.Context, r any, _ *grpc.UnaryServerInfo, h grpc.UnaryHandler) (any, error) {
			return h(ctx, r)
		}))
		s.Register(srv)
		if _, ok := srv.GetServiceInfo()[guardedmove.ProviderService]; ok {
			t.Fatal("production registration exposed development endpoint")
		}
		if registered {
			guardedmove.Register(srv, s)
		}
		go func() { _ = srv.Serve(lis) }()
		conn, err := grpc.NewClient("passthrough:///fixture", grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return net.Dial("unix", socket) }), grpc.WithTransportCredentials(insecure.NewCredentials()))
		if err != nil {
			srv.Stop()
			t.Fatal(err)
		}
		res, err := guardedmove.NewProviderClient(conn).GuardedFileMove(context.Background(), guardedFixture())
		conn.Close()
		srv.Stop()
		lis.Close()
		if registered {
			if err != nil || res == nil || f.calls != 1 {
				t.Fatalf("guarded dispatch: %v", err)
			}
		} else if status.Code(err) != codes.Unimplemented || f.calls != 0 {
			t.Fatalf("legacy peer not fail-closed: %v", err)
		}
		if old.ordinary != 0 {
			t.Fatal("legacy Move fallback occurred")
		}
	}
}
