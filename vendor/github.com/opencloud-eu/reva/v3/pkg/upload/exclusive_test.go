// SPDX-License-Identifier: Apache-2.0
package upload

import (
	"context"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
)

type exclusiveFS struct {
	storage.FS
	exclusive, creates bool
}

func (f exclusiveFS) SupportsExclusiveUpload() bool { return f.exclusive }
func (f exclusiveFS) PrepareCreatesNode() bool      { return f.creates }

func TestExclusiveDriverAdmission(t *testing.T) {
	for _, tc := range []struct {
		name  string
		fs    storage.FS
		chunk bool
		ok    bool
	}{
		{"unknown", nil, false, false},
		{"no-capability", struct{ storage.FS }{}, false, false},
		{"declined", exclusiveFS{creates: true}, false, false},
		{"no-prepare-create", exclusiveFS{exclusive: true}, false, false},
		{"both-capabilities", exclusiveFS{exclusive: true, creates: true}, false, true},
		{"legacy-chunk", exclusiveFS{exclusive: true, creates: true}, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := &coordinator{fs: tc.fs}
			err := c.checkExclusiveUpload("*", tc.chunk)
			if (err == nil) != tc.ok {
				t.Fatalf("admission=%v", err)
			}
			if err != nil {
				if _, ok := err.(errtypes.NotSupported); !ok {
					t.Fatalf("wrong error %T", err)
				}
			}
			if err := c.checkExclusiveUpload("", tc.chunk); err != nil {
				t.Fatal("ordinary upload altered")
			}
		})
	}
}

func TestExclusiveUnsupportedBeforeResolveOrSession(t *testing.T) {
	// No usable filesystem or session store; touching either would panic.
	c := &coordinator{fs: exclusiveFS{creates: true}}
	ids, err := c.InitiateUpload(context.Background(), &provider.Reference{Path: "./file"}, 3, map[string]string{"if-none-match": "*"})
	if _, ok := err.(errtypes.NotSupported); !ok || ids != nil {
		t.Fatalf("ids=%v err=%v", ids, err)
	}
}

func TestExclusiveLegacyChunkBeforeResolveOrSession(t *testing.T) {
	c := &coordinator{fs: exclusiveFS{exclusive: true, creates: true}}
	ids, err := c.InitiateUpload(context.Background(), &provider.Reference{Path: "./file-chunking-123-2-0"}, 3, map[string]string{"if-none-match": "*"})
	if _, ok := err.(errtypes.NotSupported); !ok || ids != nil {
		t.Fatalf("ids=%v err=%v", ids, err)
	}
}
