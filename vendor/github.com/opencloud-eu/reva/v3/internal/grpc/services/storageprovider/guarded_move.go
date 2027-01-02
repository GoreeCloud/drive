// SPDX-License-Identifier: Apache-2.0
package storageprovider

import (
	"context"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/guardedmove"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/uploadrecovery"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// GuardedFileMove is a development-only provider boundary. It is not
// registered, nor routed through the gateway or WebDAV handler. A qualified
// driver is required; ordinary Move is never used as a fallback.
func (s *Service) GuardedFileMove(ctx context.Context, req *provider.MoveRequest) (*provider.MoveResponse, error) {
	if !uploadrecovery.AuthenticatedOwner(ctx) {
		return nil, status.Error(codes.PermissionDenied, "guarded rename unavailable")
	}
	condition, err := guardedmove.Decode(req)
	if err != nil {
		return nil, err
	}
	if s.conf == nil || s.conf.MountID == "" || s.conf.MountID != req.Source.ResourceId.StorageId || s.conf.ExposeDataServer {
		return nil, status.Error(codes.PermissionDenied, "guarded rename unavailable")
	}
	mover, ok := s.Storage.(storage.GuardedFileMover)
	if !ok {
		return nil, status.Error(codes.Unimplemented, "guarded rename driver unavailable")
	}
	receipt, err := mover.GuardedFileMove(ctx, req.Source, req.Destination, condition)
	switch err.(type) {
	case nil:
		return guardedmove.EncodeReceipt(condition, receipt)
	case errtypes.IsAborted, errtypes.IsAlreadyExists:
		return nil, status.Error(codes.FailedPrecondition, "guarded rename precondition failed")
	case errtypes.IsNotFound, errtypes.IsPermissionDenied:
		return nil, status.Error(codes.PermissionDenied, "guarded rename unavailable")
	case errtypes.IsNotSupported:
		return nil, status.Error(codes.Unimplemented, "guarded rename driver unavailable")
	default:
		return nil, status.Error(codes.Unknown, "guarded rename outcome uncertain")
	}
}
