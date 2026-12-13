// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"context"
	"golang.org/x/sys/unix"
	"os"
	"path/filepath"
	"testing"
)

func writeFixture(t *testing.T, p, content string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}
func TestLocalInventory(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, filepath.Join(root, "nested", "file"), "abc")
	writeFixture(t, filepath.Join(root, "empty"), "")
	id, err := LocalRootIdentity(root)
	if err != nil {
		t.Fatal(err)
	}
	got, err := LocalInventory(context.Background(), root, id, 3)
	if err != nil {
		t.Fatal(err)
	}
	if got.RootIdentity != id || got.Bytes != 3 || got.Directories != 1 || len(got.Entries) != 2 || got.Entries[0].Path != "empty" || got.Entries[1].Path != "nested/file" || got.Entries[1].SHA256 != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatalf("unexpected inventory: %+v", got)
	}
	for _, expected := range []string{"", "wrong"} {
		if got, err := LocalInventory(context.Background(), root, expected, 3); err == nil || got.Entries != nil {
			t.Fatal("wrong root accepted")
		}
	}
	if got, err := LocalInventory(context.Background(), root, id, 2); err == nil || got.Entries != nil {
		t.Fatal("oversize inventory accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := LocalInventory(ctx, root, id, 3); err == nil {
		t.Fatal("cancel ignored")
	}
}
func TestLocalInventoryRejectsUnsafeEntries(t *testing.T) {
	for _, kind := range []string{"symlink", "hardlink", "fifo", "case", "reserved", "root-replaced"} {
		t.Run(kind, func(t *testing.T) {
			parent := t.TempDir()
			root := filepath.Join(parent, "root")
			if err := os.Mkdir(root, 0700); err != nil {
				t.Fatal(err)
			}
			writeFixture(t, filepath.Join(root, "file"), "abc")
			id, err := LocalRootIdentity(root)
			if err != nil {
				t.Fatal(err)
			}
			outside := filepath.Join(parent, "outside")
			writeFixture(t, outside, "outside")
			switch kind {
			case "symlink":
				err = os.Symlink(outside, filepath.Join(root, "link"))
			case "hardlink":
				err = os.Link(outside, filepath.Join(root, "link"))
			case "fifo":
				err = unix.Mkfifo(filepath.Join(root, "pipe"), 0600)
			case "case":
				writeFixture(t, filepath.Join(root, "FILE"), "x")
			case "reserved":
				writeFixture(t, filepath.Join(root, "NUL.txt"), "x")
			case "root-replaced":
				err = os.Rename(root, filepath.Join(parent, "old"))
				if err == nil {
					err = os.Mkdir(root, 0700)
				}
			}
			if err != nil {
				t.Fatal(err)
			}
			if got, err := LocalInventory(context.Background(), root, id, 100); err == nil || got.Entries != nil {
				t.Fatal("unsafe inventory admitted")
			}
			data, err := os.ReadFile(outside)
			if err != nil || string(data) != "outside" {
				t.Fatal("outside file changed")
			}
		})
	}
	p := t.TempDir()
	link := filepath.Join(p, "link")
	if err := os.Symlink(p, link); err != nil {
		t.Fatal(err)
	}
	if _, err := LocalRootIdentity(link); err == nil {
		t.Fatal("linked root accepted")
	}
}

func TestLocalDirectoryCollisionAndMountIdentity(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"Nested", "nested"} {
		if err := os.Mkdir(filepath.Join(root, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	id, err := LocalRootIdentity(root)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := LocalInventory(context.Background(), root, id, 100); err == nil || got.Entries != nil {
		t.Fatal("empty directory collision admitted")
	}
	f, st, err := rootOpen(root)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	other := st
	other.Mnt_id++
	if rootIdentity(st) == rootIdentity(other) || sameStat(st, other) {
		t.Fatal("mount identity ignored")
	}
}
