// SPDX-License-Identifier: Apache-2.0
package gateway

import (
	"context"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/uploadrecovery"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func (s *svc) InspectRecovery(ctx context.Context, req *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error) {
	return forwardRecovery(ctx, req, func(ctx context.Context, ref *provider.Reference) (uploadrecovery.Client, error) {
		if s.c == nil || s.c.StorageRegistryEndpoint == "" {
			return nil, uploadrecovery.Unavailable()
		}
		// The strict request already identifies a provider, space and parent.
		// Do not unwrap paths or obtain a legacy upload client.
		providers, e := s.findSingleSpace(ctx, ref)
		if e != nil || len(providers) != 1 || providers[0] == nil || providers[0].Address == "" || providers[0].GetProviderId() != ref.GetResourceId().GetStorageId() {
			return nil, uploadrecovery.Denied()
		}
		return pool.GetSelector[uploadrecovery.Client]("DriveProviderRecoveryV1", providers[0].Address, uploadrecovery.NewProviderClient).Next()
	})
}
func forwardRecovery(ctx context.Context, req *provider.InitiateFileUploadRequest, resolve func(context.Context, *provider.Reference) (uploadrecovery.Client, error)) (*provider.InitiateFileUploadResponse, error) {
	if !uploadrecovery.AuthenticatedOwner(ctx) {
		return nil, uploadrecovery.Denied()
	}
	parsed, e := uploadrecovery.Decode(req)
	if e != nil {
		return nil, e
	}
	client, e := resolve(ctx, req.Ref)
	if e != nil || client == nil {
		return nil, uploadrecovery.Unavailable()
	}
	res, e := client.Inspect(ctx, req)
	if e != nil {
		// Old peers cannot fulfill this method. Never call ordinary initiation.
		if status.Code(e) == codes.Unimplemented {
			return nil, status.Error(codes.Unimplemented, "recovery version unavailable")
		}
		if status.Code(e) == codes.PermissionDenied || status.Code(e) == codes.Unauthenticated {
			return nil, uploadrecovery.Denied()
		}
		return nil, uploadrecovery.Unavailable()
	}
	observed, e := uploadrecovery.CheckResponse(res, parsed, req.Ref.ResourceId, time.Now())
	if e != nil {
		return nil, e
	}
	return uploadrecovery.Encode(parsed, observed), nil
}
