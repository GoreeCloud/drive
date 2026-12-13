// SPDX-License-Identifier: Apache-2.0
package storageprovider

import (
	"context"
	"net/url"
	"testing"

	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
)

type missingUploadTarget struct{ storage.FS }

func (missingUploadTarget) GetMD(context.Context, *provider.Reference, []string, []string) (*provider.ResourceInfo, error) {
	return nil, errtypes.NotFound("fixture")
}

type recordingCoordinator struct {
	upload.Coordinator
	metadata map[string]string
	err      error
}

func (c *recordingCoordinator) InitiateUpload(_ context.Context, _ *provider.Reference, _ int64, metadata map[string]string) (map[string]string, error) {
	c.metadata = metadata
	if c.err != nil {
		return nil, c.err
	}
	return map[string]string{"simple": "fixture-session"}, nil
}

func TestExclusiveIntentReachesCoordinator(t *testing.T) {
	for _, tc := range []struct {
		name      string
		exclusive bool
		err       error
		code      rpc.Code
	}{
		{"exclusive", true, nil, rpc.Code_CODE_OK},
		{"ordinary", false, nil, rpc.Code_CODE_OK},
		{"unsupported", true, errtypes.NotSupported("fixture"), rpc.Code_CODE_UNIMPLEMENTED},
		{"collision", true, errtypes.Aborted("fixture"), rpc.Code_CODE_ABORTED},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := &recordingCoordinator{err: tc.err}
			s := &Service{conf: &config{}, Storage: missingUploadTarget{}, Coordinator: c, dataServerURL: &url.URL{Scheme: "https", Host: "fixture.invalid"}}
			req := &provider.InitiateFileUploadRequest{Ref: &provider.Reference{Path: "./file"}}
			if tc.exclusive {
				req.Options = &provider.InitiateFileUploadRequest_IfNotExist{IfNotExist: true}
			}
			res, err := s.InitiateFileUpload(context.Background(), req)
			if err != nil || res.GetStatus().GetCode() != tc.code {
				t.Fatalf("res=%v err=%v", res, err)
			}
			if (c.metadata["if-none-match"] == "*") != tc.exclusive {
				t.Fatal("exclusive intent lost or added")
			}
		})
	}
}
