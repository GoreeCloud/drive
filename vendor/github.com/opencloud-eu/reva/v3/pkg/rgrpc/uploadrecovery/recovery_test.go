// SPDX-License-Identifier: Apache-2.0
package uploadrecovery

import (
	"context"
	auth "github.com/cs3org/go-cs3apis/cs3/auth/provider/v1beta1"
	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/auth/scope"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/proto"
	"strings"
	"testing"
	"time"
)

func fixtureRequest() *provider.InitiateFileUploadRequest {
	return &provider.InitiateFileUploadRequest{
		Ref:     &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "provider", SpaceId: "space", OpaqueId: "parent"}, Path: "./fixture.txt"},
		Options: &provider.InitiateFileUploadRequest_IfNotExist{IfNotExist: true},
		Opaque:  plain(map[string]string{SessionKey: "27b75dcc-8026-42a3-8835-faf9fc3aeb4e", SourceKey: strings.Repeat("a", 64), LengthKey: "6", OffsetKey: "3", PrefixKey: strings.Repeat("b", 64)}),
	}
}
func TestRequestAndResponseBounds(t *testing.T) {
	req := fixtureRequest()
	p, e := Decode(req)
	if e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	obs := Observation{"new-resource", now.Add(time.Minute).Unix()}
	res := Encode(p, obs)
	if got, e := CheckResponse(res, p, req.Ref.ResourceId, now); e != nil || got != obs {
		t.Fatal(got, e)
	}
	for _, mutate := range []func(*provider.InitiateFileUploadRequest){
		func(r *provider.InitiateFileUploadRequest) { r.Ref.Path = "../bad" },
		func(r *provider.InitiateFileUploadRequest) { r.Ref.Path = "./NUL.txt" },
		func(r *provider.InitiateFileUploadRequest) { r.Ref.Path = "file-chunking-123-2-0" },
		func(r *provider.InitiateFileUploadRequest) { r.Ref.ResourceId.StorageId = "" },
		func(r *provider.InitiateFileUploadRequest) { r.Ref.ResourceId.OpaqueId = "../outside" },
		func(r *provider.InitiateFileUploadRequest) { r.Options = nil },
		func(r *provider.InitiateFileUploadRequest) { r.LockId = "extra" },
		func(r *provider.InitiateFileUploadRequest) { r.Opaque.Map[OffsetKey].Value = []byte("03") },
		func(r *provider.InitiateFileUploadRequest) { r.Opaque.Map[OffsetKey].Value = []byte("6") },
		func(r *provider.InitiateFileUploadRequest) {
			r.Opaque.Map[SourceKey].Value = []byte(strings.Repeat("A", 64))
		},
		func(r *provider.InitiateFileUploadRequest) { r.Opaque.Map[SessionKey].Value = []byte("../outside") },
		func(r *provider.InitiateFileUploadRequest) { r.Opaque.Map[PrefixKey].Decoder = "json" },
		func(r *provider.InitiateFileUploadRequest) { r.Opaque.Map["extra"] = r.Opaque.Map[PrefixKey] },
		func(r *provider.InitiateFileUploadRequest) { r.ProtoReflect().SetUnknown([]byte{0xa0, 0x06, 0x01}) },
	} {
		bad := proto.Clone(req).(*provider.InitiateFileUploadRequest)
		mutate(bad)
		if _, e = Decode(bad); e == nil {
			t.Fatal("bad request accepted")
		}
	}
	for _, mutate := range []func(*provider.InitiateFileUploadResponse){
		func(r *provider.InitiateFileUploadResponse) { r.Status = nil },
		func(r *provider.InitiateFileUploadResponse) {
			r.Protocols = []*provider.FileUploadProtocol{{Protocol: "tus", UploadEndpoint: "https://other.invalid/"}}
		},
		func(r *provider.InitiateFileUploadResponse) { r.Opaque.Map[SessionKey].Value = []byte("different") },
		func(r *provider.InitiateFileUploadResponse) { r.Opaque.Map[OffsetKey].Value = []byte("4") },
		func(r *provider.InitiateFileUploadResponse) { r.Opaque.Map[ResourceKey].Value = []byte("parent") },
		func(r *provider.InitiateFileUploadResponse) { r.Opaque.Map[ExpiryKey].Value = []byte("1") },
		func(r *provider.InitiateFileUploadResponse) {
			r.Opaque.Map[PrefixKey].Value = []byte(strings.Repeat("c", 64))
		},
	} {
		bad := proto.Clone(res).(*provider.InitiateFileUploadResponse)
		mutate(bad)
		if _, e = CheckResponse(bad, p, req.Ref.ResourceId, now); e == nil {
			t.Fatal("bad response accepted")
		}
	}
}
func TestOwnerGate(t *testing.T) {
	scopes, e := scope.AddOwnerScope(nil)
	if e != nil {
		t.Fatal(e)
	}
	actor := &user.User{Id: &user.UserId{OpaqueId: "fixture", Type: user.UserType_USER_TYPE_PRIMARY}}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(ctxpkg.TokenHeader, "fixture"))
	ctx = ctxpkg.ContextSetToken(ctx, "fixture")
	ctx = ctxpkg.ContextSetUser(ctx, actor)
	ctx = ctxpkg.ContextSetScopes(ctx, scopes)
	if !AuthenticatedOwner(ctx) {
		t.Fatal("owner denied")
	}
	for _, bad := range []context.Context{
		context.Background(),
		ctxpkg.ContextSetToken(ctx, ""),
		metadata.NewIncomingContext(ctx, metadata.Pairs(ctxpkg.TokenHeader, "fixture", ctxpkg.TokenHeader, "fixture")),
		ctxpkg.ContextSetScopes(ctx, map[string]*auth.Scope{"user": {Role: auth.Role_ROLE_VIEWER, Resource: scopes["user"].Resource}}),
		ctxpkg.ContextSetScopes(ctx, map[string]*auth.Scope{"user": scopes["user"], "publicshare:fixture": scopes["user"]}),
		ctxpkg.ContextSetUser(ctx, &user.User{Id: &user.UserId{OpaqueId: "fixture", Type: user.UserType_USER_TYPE_SERVICE}}),
	} {
		if AuthenticatedOwner(bad) {
			t.Fatal("invalid owner accepted")
		}
	}
}
