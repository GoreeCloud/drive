// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"crypto/sha256"
	"io"
	"testing"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
)

// This characterization test records why an ETag alone cannot prove a
// reviewed byte revision in the current decomposed driver. Both writes
// have the same client-supplied modification time and stable resource ID.
func TestGuardedRenameLegacyETagCharacterization(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	id := uuid.NewString()
	ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: id}}
	path := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "fixture"}
	mtime := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	body1, body2 := []byte("original"), []byte("modified")
	write := func(body []byte, existing bool) {
		t.Helper()
		info := storage.UploadInfo{NodeExisted: existing, ParentID: space, Name: "fixture", Size: int64(len(body)), MTime: mtime, Source: &storage.UploadSource{Body: io.NopCloser(bytes.NewReader(body)), Length: int64(len(body))}}
		if !existing {
			info.IfNoneMatch = "*"
		}
		res, err := f.PrepareUpload(ctx, ref, uuid.NewString(), info)
		if err != nil || res == nil || !res.Committed {
			t.Fatalf("write: %v", err)
		}
	}
	write(body1, false)
	before, err := f.GetMD(ctx, path, nil, []string{"etag"})
	if err != nil {
		t.Fatal(err)
	}
	write(body2, true)
	after, err := f.GetMD(ctx, path, nil, []string{"etag"})
	if err != nil {
		t.Fatal(err)
	}
	gotID, gotHash := readExclusiveFixture(t, ctx, f, space, "fixture")
	if gotID != id || gotHash != sha256.Sum256(body2) {
		t.Fatal("second write not committed")
	}
	if before.GetEtag() == "" || after.GetEtag() == "" {
		t.Fatal("missing ETag")
	}
	if before.GetEtag() != after.GetEtag() {
		t.Log("driver now distinguishes same-mtime revisions")
		return
	}
	t.Log("confirmed: same resource ID and ETag, distinct committed bytes")
}
