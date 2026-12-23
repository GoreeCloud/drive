// SPDX-License-Identifier: Apache-2.0
package posix

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"io"
	"strings"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
)

// A version has to be delivered with its own checksum. With the one of the current
// content every client that compares them would refuse an intact version.
func TestRevisionChecksums(t *testing.T) {
	ctx, f, space, _ := exclusivePosixFixture(t)
	log := zerolog.Nop()
	store := upload.NewFileStore(t.TempDir(), upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	ref := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "report.txt"}
	sum := func(s string) string { h := sha1.Sum([]byte(s)); return hex.EncodeToString(h[:]) }
	contents := []string{"first", "second one", "third"}
	for _, content := range contents {
		res, err := c.InitiateUpload(ctx, ref, int64(len(content)), map[string]string{"providerID": "fixture"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: "/" + res["simple"]}, Body: io.NopCloser(strings.NewReader(content)), Length: int64(len(content))}, nil); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want ...string) []*provider.FileVersion {
		t.Helper()
		versions, err := f.ListRevisions(ctx, ref)
		if err != nil || len(versions) != len(want) {
			t.Fatalf("%d versions, want %d: %v", len(versions), len(want), err)
		}
		found := map[string]bool{}
		for _, v := range versions {
			info, r, err := f.DownloadRevision(ctx, ref, v.GetKey(), func(*provider.ResourceInfo) bool { return true })
			if err != nil {
				t.Fatal(err)
			}
			data, err := io.ReadAll(r)
			_ = r.Close()
			if err != nil {
				t.Fatal(err)
			}
			if info.GetChecksum().GetSum() != sum(string(data)) || info.GetSize() != uint64(len(data)) || info.GetEtag() != v.GetEtag() {
				t.Fatalf("version %q is described as %v", data, info)
			}
			found[string(data)] = true
		}
		for _, w := range want {
			if !found[w] {
				t.Fatalf("version %q is missing", w)
			}
		}
		return versions
	}
	versions := check("first", "second one")
	// Restoring keeps the content that it replaces, and the file gets the old checksum.
	for _, v := range versions {
		if v.GetSize() == uint64(len("first")) {
			if _, err := f.RestoreRevision(ctx, ref, v.GetKey()); err != nil {
				t.Fatal(err)
			}
		}
	}
	check("second one", "third")
	info, err := f.GetMD(ctx, ref, nil, nil)
	if err != nil || info.GetChecksum().GetSum() != sum("first") || info.GetSize() != 5 {
		t.Fatalf("restored file: %v %v", info, err)
	}
}
