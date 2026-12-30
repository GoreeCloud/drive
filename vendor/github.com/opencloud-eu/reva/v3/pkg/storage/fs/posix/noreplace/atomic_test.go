// SPDX-License-Identifier: Apache-2.0
package noreplace

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestRenameAtomicNoFallback(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "old")
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(old, []byte("source"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	err := RenameAtomic(old, dest)
	if !errors.Is(err, fs.ErrExist) && !errors.Is(err, errors.ErrUnsupported) {
		t.Fatalf("collision: %v", err)
	}
	for path, want := range map[string]string{old: "source", dest: "existing"} {
		b, err := os.ReadFile(path)
		if err != nil || string(b) != want {
			t.Fatalf("collision altered fixture %v", err)
		}
	}
	next := filepath.Join(dir, "next")
	err = RenameAtomic(old, next)
	if errors.Is(err, errors.ErrUnsupported) {
		if b, e := os.ReadFile(old); e != nil || string(b) != "source" {
			t.Fatal("unsupported operation changed source")
		}
		if _, e := os.Lstat(next); !errors.Is(e, fs.ErrNotExist) {
			t.Fatal("unsupported operation created destination")
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	if b, e := os.ReadFile(next); e != nil || string(b) != "source" {
		t.Fatal("renamed content changed")
	}
	if _, e := os.Lstat(old); !errors.Is(e, fs.ErrNotExist) {
		t.Fatal("source remains")
	}
}
