// SPDX-License-Identifier: Apache-2.0
package storageprovider

import (
	"context"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/uploadrecovery"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
)

func (s *Service) InspectRecovery(ctx context.Context, req *provider.InitiateFileUploadRequest) (*provider.InitiateFileUploadResponse, error) {
	if !uploadrecovery.AuthenticatedOwner(ctx) {
		return nil, uploadrecovery.Denied()
	}
	parsed, e := uploadrecovery.Decode(req)
	if e != nil {
		return nil, e
	}
	if s.conf == nil || s.conf.MountID == "" || s.conf.MountID != req.Ref.GetResourceId().GetStorageId() || s.conf.ExposeDataServer {
		return nil, uploadrecovery.Denied()
	}
	inspector, ok := s.Coordinator.(interface {
		InspectExclusiveRecovery(context.Context, upload.RecoveryRequest) (upload.RecoveryObservation, error)
	})
	if !ok {
		return nil, uploadrecovery.Unavailable()
	}
	result, e := inspector.InspectExclusiveRecovery(ctx, upload.RecoveryRequest{
		SessionID: parsed.Session, Destination: req.Ref, Size: parsed.Size, SourceSHA256: parsed.Source, Offset: parsed.Offset, PrefixSHA256: parsed.Prefix,
	})
	if e != nil || result.SessionID != parsed.Session || result.Offset != parsed.Offset || result.Size != parsed.Size || result.PrefixSHA256 != parsed.Prefix || result.Resource.GetStorageId() != s.conf.MountID || result.Resource.GetSpaceId() != req.Ref.GetResourceId().GetSpaceId() {
		return nil, uploadrecovery.Denied()
	}
	res := uploadrecovery.Encode(parsed, uploadrecovery.Observation{Resource: result.Resource.GetOpaqueId(), Expires: result.Expires.Unix()})
	if _, e = uploadrecovery.CheckResponse(res, parsed, req.Ref.ResourceId, time.Now()); e != nil {
		return nil, e
	}
	return res, nil
}
