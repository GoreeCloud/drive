// SPDX-License-Identifier: Apache-2.0

// Package guardedmove defines a development-only, versioned guarded rename
// contract. It is deliberately not registered by the runtime.
package guardedmove

import (
	"context"
	"regexp"
	"strings"

	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"golang.org/x/text/unicode/norm"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
)

const (
	ProviderService = "goreecloud.drive.rename.v1.ProviderGuard"
	Method          = "GuardedFileMove"
	SourceIDKey     = "gc-rename-source-id"
	ETagKey         = "gc-rename-if-match"
	SHA256Key       = "gc-rename-source-sha256"
	ReceiptETagKey  = "gc-rename-result-etag"
	maxMessage      = 4096
)

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.@+-]{1,512}$`)
var digestPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
var etagPattern = regexp.MustCompile(`^"[A-Za-z0-9._:-]{1,160}"$`)
var namePattern = regexp.MustCompile(`^[A-Za-z0-9_.@+ -]{1,255}$`)
var reserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)`)
var chunk = regexp.MustCompile(`-chunking-\w+-[0-9]+-[0-9]+$`)

func validID(s string) bool {
	return idPattern.MatchString(s) && s != "." && !strings.Contains(s, "..")
}
func known(m proto.Message) bool {
	return m != nil && m.ProtoReflect().IsValid() && len(m.ProtoReflect().GetUnknown()) == 0
}
func validRef(r *provider.Reference) bool {
	if !known(r) || !known(r.GetResourceId()) {
		return false
	}
	id := r.ResourceId
	if !validID(id.StorageId) || !validID(id.SpaceId) || !validID(id.OpaqueId) {
		return false
	}
	if !strings.HasPrefix(r.Path, "./") {
		return false
	}
	n := strings.TrimPrefix(r.Path, "./")
	return namePattern.MatchString(n) && n != "." && n != ".." && strings.TrimSpace(n) == n && !strings.HasSuffix(n, ".") && !reserved.MatchString(n) && !chunk.MatchString(n)
}
func fields(o *types.Opaque, keys ...string) (map[string]string, bool) {
	if !known(o) || len(o.Map) != len(keys) {
		return nil, false
	}
	out := map[string]string{}
	for _, k := range keys {
		v := o.Map[k]
		if !known(v) || v.Decoder != "plain" || len(v.Value) == 0 || len(v.Value) > 512 {
			return nil, false
		}
		out[k] = string(v.Value)
	}
	return out, true
}
func plain(values map[string]string) *types.Opaque {
	o := &types.Opaque{Map: map[string]*types.OpaqueEntry{}}
	for k, v := range values {
		o.Map[k] = &types.OpaqueEntry{Decoder: "plain", Value: []byte(v)}
	}
	return o
}

// Decode deliberately accepts only explicit parent-relative, ASCII file
// names and a single strong ETag. Broader naming is a future qualification,
// not an implicit expansion of the guarded mutation.
func Decode(req *provider.MoveRequest) (storage.GuardedMoveCondition, error) {
	bad := status.Error(codes.InvalidArgument, "invalid guarded file rename")
	if !known(req) || proto.Size(req) > maxMessage || req.LockId != "" || !validRef(req.Source) || !validRef(req.Destination) {
		return storage.GuardedMoveCondition{}, bad
	}
	a, b := req.Source, req.Destination
	if !proto.Equal(a.ResourceId, b.ResourceId) || strings.EqualFold(norm.NFC.String(a.Path), norm.NFC.String(b.Path)) {
		return storage.GuardedMoveCondition{}, bad
	}
	f, ok := fields(req.Opaque, SourceIDKey, ETagKey, SHA256Key)
	if !ok || !validID(f[SourceIDKey]) || f[SourceIDKey] == a.ResourceId.OpaqueId || f[SourceIDKey] == a.ResourceId.SpaceId || !etagPattern.MatchString(f[ETagKey]) || !digestPattern.MatchString(f[SHA256Key]) {
		return storage.GuardedMoveCondition{}, bad
	}
	return storage.GuardedMoveCondition{SourceID: f[SourceIDKey], IfMatch: f[ETagKey], SHA256: f[SHA256Key]}, nil
}
func EncodeReceipt(condition storage.GuardedMoveCondition, receipt storage.GuardedMoveReceipt) (*provider.MoveResponse, error) {
	if receipt.SourceID != condition.SourceID || !etagPattern.MatchString(receipt.ETag) || !digestPattern.MatchString(condition.SHA256) || receipt.SHA256 != condition.SHA256 {
		return nil, status.Error(codes.DataLoss, "guarded rename outcome uncertain")
	}
	return &provider.MoveResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}, Opaque: plain(map[string]string{SourceIDKey: receipt.SourceID, ReceiptETagKey: receipt.ETag, SHA256Key: receipt.SHA256})}, nil
}
func CheckReceipt(res *provider.MoveResponse, c storage.GuardedMoveCondition) (storage.GuardedMoveReceipt, error) {
	uncertain := status.Error(codes.DataLoss, "guarded rename outcome uncertain")
	if !known(res) || proto.Size(res) > maxMessage || !known(res.GetStatus()) || res.Status.Code != rpc.Code_CODE_OK {
		return storage.GuardedMoveReceipt{}, uncertain
	}
	f, ok := fields(res.Opaque, SourceIDKey, ReceiptETagKey, SHA256Key)
	if !ok || f[SourceIDKey] != c.SourceID || !etagPattern.MatchString(f[ReceiptETagKey]) || !digestPattern.MatchString(c.SHA256) || f[SHA256Key] != c.SHA256 {
		return storage.GuardedMoveReceipt{}, uncertain
	}
	return storage.GuardedMoveReceipt{SourceID: f[SourceIDKey], ETag: f[ReceiptETagKey], SHA256: f[SHA256Key]}, nil
}

type Server interface {
	GuardedFileMove(context.Context, *provider.MoveRequest) (*provider.MoveResponse, error)
}
type Client interface {
	GuardedFileMove(context.Context, *provider.MoveRequest) (*provider.MoveResponse, error)
}
type client struct{ cc grpc.ClientConnInterface }

func NewProviderClient(cc grpc.ClientConnInterface) Client { return &client{cc} }
func (c *client) GuardedFileMove(ctx context.Context, req *provider.MoveRequest) (*provider.MoveResponse, error) {
	condition, err := Decode(req)
	if err != nil {
		return nil, err
	}
	res := &provider.MoveResponse{}
	// A distinct RPC path is essential: legacy peers must return Unimplemented,
	// not interpret the condition as ignorable opaque data in ordinary Move.
	if err := c.cc.Invoke(ctx, "/"+ProviderService+"/"+Method, req, res, grpc.MaxCallRecvMsgSize(8192), grpc.MaxCallSendMsgSize(8192)); err != nil {
		return nil, err
	}
	if _, err := CheckReceipt(res, condition); err != nil {
		return nil, err
	}
	return res, nil
}

// Register is used only by isolated development fixtures until the storage
// driver, gateway authorization and whole deployment are qualified.
func Register(reg grpc.ServiceRegistrar, srv Server) {
	full := "/" + ProviderService + "/" + Method
	reg.RegisterService(&grpc.ServiceDesc{ServiceName: ProviderService, HandlerType: (*Server)(nil), Methods: []grpc.MethodDesc{{MethodName: Method, Handler: func(s any, ctx context.Context, decode func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
		req := &provider.MoveRequest{}
		if err := decode(req); err != nil {
			return nil, err
		}
		handler := func(ctx context.Context, r any) (any, error) {
			return s.(Server).GuardedFileMove(ctx, r.(*provider.MoveRequest))
		}
		if interceptor == nil {
			return handler(ctx, req)
		}
		return interceptor(ctx, req, &grpc.UnaryServerInfo{Server: s, FullMethod: full}, handler)
	}}}}, srv)
}
