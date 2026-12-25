// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"testing"

	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
)

func TestExclusivePrepareAdmission(t *testing.T) {
	info := storage.UploadInfo{IfNoneMatch: "*", ParentID: "parent", Name: "file"}
	if err := exclusivePrepareAdmission(true, false, info); err != nil {
		t.Fatal(err)
	}
	if _, ok := exclusivePrepareAdmission(false, false, info).(errtypes.NotSupported); !ok {
		t.Fatal("unsupported driver admitted")
	}
	if _, ok := exclusivePrepareAdmission(true, true, info).(errtypes.Aborted); !ok {
		t.Fatal("existing node admitted")
	}
	existing := info
	existing.NodeExisted = true
	if _, ok := exclusivePrepareAdmission(true, false, existing).(errtypes.Aborted); !ok {
		t.Fatal("existing session admitted")
	}
	for _, missing := range []storage.UploadInfo{
		{IfNoneMatch: "*", Name: "file"}, {IfNoneMatch: "*", ParentID: "parent"},
	} {
		if _, ok := exclusivePrepareAdmission(true, false, missing).(errtypes.BadRequest); !ok {
			t.Fatal("missing destination admitted")
		}
	}
	if err := exclusivePrepareAdmission(false, true, storage.UploadInfo{}); err != nil {
		t.Fatal("ordinary upload altered")
	}
}
