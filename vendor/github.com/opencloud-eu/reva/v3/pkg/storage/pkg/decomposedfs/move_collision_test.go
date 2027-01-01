// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
)

// Resolve a free destination, then publish a competing item before invoking
// the real tree mutation, reproducing the race deterministically.
func TestMoveTreeLateDestinationCollision(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	fs := f.(*Decomposedfs)
	ref := func(name string) *provider.Reference {
		return &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: name}
	}
	a, b := uuid.NewString(), uuid.NewString()
	if _, err := exclusivePrepare(ctx, f, space, a, uuid.NewString(), "source", []byte("original")); err != nil {
		t.Fatal(err)
	}
	src, err := fs.lu.NodeFromResource(ctx, ref("source"))
	if err != nil || !src.Exists {
		t.Fatalf("source: %v", err)
	}
	dst, err := fs.lu.NodeFromResource(ctx, ref("destination"))
	if err != nil || dst.Exists {
		t.Fatalf("destination: %v", err)
	}
	if _, err := exclusivePrepare(ctx, f, space, b, uuid.NewString(), "destination", []byte("competing")); err != nil {
		t.Fatal(err)
	}
	if err := fs.tp.Move(ctx, src, dst); err == nil {
		t.Fatal("late collision was overwritten")
	} else if _, ok := err.(errtypes.AlreadyExists); !ok {
		t.Fatalf("unexpected collision %T: %v", err, err)
	}
	for _, x := range []struct{ name, id, body string }{{"source", a, "original"}, {"destination", b, "competing"}} {
		id, sum := readExclusiveFixture(t, ctx, f, space, x.name)
		if id != x.id || sum != sha256.Sum256([]byte(x.body)) {
			t.Fatalf("%s identity or bytes changed", x.name)
		}
	}
	// Existing resolved destination must also be refused without deletion.
	dst, err = fs.lu.NodeFromResource(ctx, ref("destination"))
	if err != nil || !dst.Exists {
		t.Fatalf("destination: %v", err)
	}
	if err := fs.tp.Move(ctx, src, dst); err == nil {
		t.Fatal("known collision admitted")
	}
	id, sum := readExclusiveFixture(t, ctx, f, space, "destination")
	if id != b || sum != sha256.Sum256([]byte("competing")) {
		t.Fatal("known destination changed")
	}
	// Success into a genuinely free target preserves stable identity.
	free, err := fs.lu.NodeFromResource(ctx, ref("renamed"))
	if err != nil || free.Exists {
		t.Fatalf("free: %v", err)
	}
	if err := fs.tp.Move(ctx, src, free); err != nil {
		t.Fatal(err)
	}
	id, sum = readExclusiveFixture(t, ctx, f, space, "renamed")
	if id != a || sum != sha256.Sum256([]byte("original")) {
		t.Fatal("rename identity or bytes changed")
	}
	if _, err := os.Lstat(filepath.Join(src.ParentPath(), "source")); !os.IsNotExist(err) {
		t.Fatalf("old path remains: %v", err)
	}
}
