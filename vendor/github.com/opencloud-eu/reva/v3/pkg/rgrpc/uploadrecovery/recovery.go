// SPDX-License-Identifier: Apache-2.0
// Package uploadrecovery implements the internal v1 observation-only RPC.
// It intentionally uses the existing CS3 upload request/response messages
// and distinct service names so auth and readonly interceptors recognize the
// operation and older peers cannot fall back to InitiateFileUpload.
package uploadrecovery

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"

	auth "github.com/cs3org/go-cs3apis/cs3/auth/provider/v1beta1"
	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/google/uuid"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

const (
	ProviderService       = "goreecloud.drive.transfer.v1.ProviderRecovery"
	GatewayService        = "goreecloud.drive.transfer.v1.GatewayRecovery"
	Method                = "Inspect"
	SessionKey            = "gc-recovery-session"
	SourceKey             = "gc-recovery-source-sha256"
	LengthKey             = "gc-recovery-length"
	OffsetKey             = "gc-recovery-offset"
	PrefixKey             = "gc-recovery-prefix-sha256"
	ResourceKey           = "gc-recovery-resource"
	ExpiryKey             = "gc-recovery-expires"
	maxSize         int64 = 32 << 20
)

var hashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.@+-]{1,512}$`)
var namePattern = regexp.MustCompile(`^[A-Za-z0-9_.@+ -]{1,255}$`)
var reserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)`)
var chunk = regexp.MustCompile(`-chunking-\w+-[0-9]+-[0-9]+$`)

type Request struct {
	Session, Source, Prefix string
	Size, Offset            int64
}
type Observation struct {
	Resource string
	Expires  int64
}

func Denied() error      { return status.Error(codes.PermissionDenied, "recoverable upload unavailable") }
func Unavailable() error { return status.Error(codes.Unavailable, "recovery observation unavailable") }

// AuthenticatedOwner is an additional gate after the existing token/auth
// interceptors. The gateway's legacy unprotected service name does not
// cover these new services. No scoped public/share or service credential
// is accepted. The token itself is never returned or logged here.
func AuthenticatedOwner(ctx context.Context) bool {
	u, ok := ctxpkg.ContextGetUser(ctx)
	token, tokenOK := ctxpkg.ContextGetToken(ctx)
	scopes, scopeOK := ctxpkg.ContextGetScopes(ctx)
	md, _ := metadata.FromIncomingContext(ctx)
	credentials := md.Get(ctxpkg.TokenHeader)
	if !ok || u.GetId().GetOpaqueId() == "" || u.GetId().GetType() != user.UserType_USER_TYPE_PRIMARY || !tokenOK || token == "" || len(credentials) != 1 || credentials[0] != token || !scopeOK || len(scopes) != 1 {
		return false
	}
	scope := scopes["user"]
	if scope == nil || scope.GetRole() != auth.Role_ROLE_OWNER || scope.GetResource().GetDecoder() != "json" || len(scope.GetResource().GetValue()) > 1024 {
		return false
	}
	ref := &provider.Reference{}
	return protojson.Unmarshal(scope.GetResource().GetValue(), ref) == nil && ref.GetPath() == "/" && ref.GetResourceId() == nil && ctx.Err() == nil
}
func validID(s string) bool { return idPattern.MatchString(s) && s != "." && s != ".." }
func validUUID(s string) bool {
	v, e := uuid.Parse(s)
	return e == nil && v != uuid.Nil && v.String() == s
}
func known(m proto.Message) bool { return m != nil && len(m.ProtoReflect().GetUnknown()) == 0 }
func number(s string) (int64, bool) {
	v, e := strconv.ParseInt(s, 10, 64)
	return v, e == nil && v >= 0 && strconv.FormatInt(v, 10) == s
}
func fields(o *types.Opaque, keys ...string) (map[string]string, bool) {
	if o == nil || !known(o) || len(o.Map) != len(keys) {
		return nil, false
	}
	out := map[string]string{}
	for _, key := range keys {
		v := o.Map[key]
		if v == nil || !known(v) || v.Decoder != "plain" || len(v.Value) == 0 || len(v.Value) > 512 {
			return nil, false
		}
		out[key] = string(v.Value)
	}
	return out, true
}
func Decode(req *provider.InitiateFileUploadRequest) (Request, error) {
	bad := status.Error(codes.InvalidArgument, "invalid recovery observation request")
	if req == nil || !known(req) || proto.Size(req) > 4096 || !req.GetIfNotExist() || req.GetLockId() != "" {
		return Request{}, bad
	}
	ref := req.GetRef()
	id := ref.GetResourceId()
	if ref == nil || id == nil || !known(ref) || !known(id) || !validID(id.GetStorageId()) || !validID(id.GetSpaceId()) || !validID(id.GetOpaqueId()) {
		return Request{}, bad
	}
	name := strings.TrimPrefix(ref.GetPath(), "./")
	if !namePattern.MatchString(name) || name == "." || name == ".." || strings.TrimSpace(name) != name || strings.HasSuffix(name, ".") || reserved.MatchString(name) || chunk.MatchString(name) {
		return Request{}, bad
	}
	f, ok := fields(req.Opaque, SessionKey, SourceKey, LengthKey, OffsetKey, PrefixKey)
	if !ok {
		return Request{}, bad
	}
	size, sok := number(f[LengthKey])
	offset, ook := number(f[OffsetKey])
	if !sok || !ook || size < 1 || size > maxSize || offset >= size || !validUUID(f[SessionKey]) || !hashPattern.MatchString(f[SourceKey]) || !hashPattern.MatchString(f[PrefixKey]) {
		return Request{}, bad
	}
	return Request{f[SessionKey], f[SourceKey], f[PrefixKey], size, offset}, nil
}
func plain(values map[string]string) *types.Opaque {
	o := &types.Opaque{Map: map[string]*types.OpaqueEntry{}}
	for k, v := range values {
		o.Map[k] = &types.OpaqueEntry{Decoder: "plain", Value: []byte(v)}
	}
	return o
}
func Encode(req Request, obs Observation) *provider.InitiateFileUploadResponse {
	return &provider.InitiateFileUploadResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}, Opaque: plain(map[string]string{
		SessionKey: req.Session, LengthKey: strconv.FormatInt(req.Size, 10), OffsetKey: strconv.FormatInt(req.Offset, 10), PrefixKey: req.Prefix, ResourceKey: obs.Resource, ExpiryKey: strconv.FormatInt(obs.Expires, 10),
	})}
}

// CheckResponse rejects capability/protocol fields and unbound observations.
// No provider error detail is forwarded across the gateway.
func CheckResponse(res *provider.InitiateFileUploadResponse, req Request, parent *provider.ResourceId, now time.Time) (Observation, error) {
	if res == nil || !known(res) || proto.Size(res) > 4096 || res.GetStatus() == nil || !known(res.GetStatus()) || res.GetStatus().GetCode() != rpc.Code_CODE_OK || len(res.Protocols) != 0 {
		return Observation{}, Unavailable()
	}
	f, ok := fields(res.Opaque, SessionKey, LengthKey, OffsetKey, PrefixKey, ResourceKey, ExpiryKey)
	expiry, eok := number(f[ExpiryKey])
	if !ok || !eok || expiry <= now.Unix() || expiry > now.Add(24*time.Hour).Unix() || f[SessionKey] != req.Session || f[LengthKey] != strconv.FormatInt(req.Size, 10) || f[OffsetKey] != strconv.FormatInt(req.Offset, 10) || f[PrefixKey] != req.Prefix || !validID(f[ResourceKey]) || f[ResourceKey] == parent.GetOpaqueId() || f[ResourceKey] == parent.GetSpaceId() {
		return Observation{}, Unavailable()
	}
	return Observation{f[ResourceKey], expiry}, nil
}

type Server interface {
	InspectRecovery(context.Context, *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error)
}
type Client interface {
	Inspect(context.Context, *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error)
}
type client struct {
	cc      grpc.ClientConnInterface
	service string
}

func NewProviderClient(cc grpc.ClientConnInterface) Client { return &client{cc, ProviderService} }
func NewGatewayClient(cc grpc.ClientConnInterface) Client  { return &client{cc, GatewayService} }
func (c *client) Inspect(ctx context.Context, req *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error) {
	res := &provider.InitiateFileUploadResponse{}
	if e := c.cc.Invoke(ctx, "/"+c.service+"/"+Method, req, res, grpc.MaxCallRecvMsgSize(8192), grpc.MaxCallSendMsgSize(8192)); e != nil {
		return nil, e
	}
	return res, nil
}
func Register(reg grpc.ServiceRegistrar, service string, srv Server) {
	if service != ProviderService && service != GatewayService {
		panic("unknown recovery service")
	}
	full := "/" + service + "/" + Method
	desc := grpc.ServiceDesc{ServiceName: service, HandlerType: (*Server)(nil), Methods: []grpc.MethodDesc{{MethodName: Method, Handler: func(s any, ctx context.Context, decode func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
		req := &provider.InitiateFileUploadRequest{}
		if e := decode(req); e != nil {
			return nil, e
		}
		handler := func(ctx context.Context, r any) (any, error) {
			return s.(Server).InspectRecovery(ctx, r.(*provider.InitiateFileUploadRequest))
		}
		if interceptor == nil {
			return handler(ctx, req)
		}
		return interceptor(ctx, req, &grpc.UnaryServerInfo{Server: s, FullMethod: full}, handler)
	}}}}
	reg.RegisterService(&desc, srv)
}
