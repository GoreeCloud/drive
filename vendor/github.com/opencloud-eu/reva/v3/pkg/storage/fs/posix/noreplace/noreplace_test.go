// SPDX-License-Identifier: Apache-2.0

package noreplace

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestRenameNeverReplaces(t *testing.T) {
	for name, move := range map[string]func(string, string) error{"system": Rename, "fallback": fallback} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			at := func(n string) string { return filepath.Join(dir, n) }
			write := func(n, content string) {
				t.Helper()
				if err := os.WriteFile(at(n), []byte(content), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			want := func(n, content string) {
				t.Helper()
				if got, err := os.ReadFile(at(n)); err != nil || string(got) != content {
					t.Fatalf("%s: %q %v", n, got, err)
				}
			}
			write("a", "a")
			write("b", "b")
			if err := move(at("a"), at("b")); !errors.Is(err, fs.ErrExist) {
				t.Fatalf("file over file: %v", err)
			}
			want("a", "a")
			want("b", "b")
			if err := move(at("a"), at("c")); err != nil {
				t.Fatal(err)
			}
			want("c", "a")
			if _, err := os.Lstat(at("a")); !errors.Is(err, fs.ErrNotExist) {
				t.Fatal("the old name remains")
			}
			for _, n := range []string{"d", "e", "f"} {
				if err := os.Mkdir(at(n), 0o700); err != nil {
					t.Fatal(err)
				}
			}
			write("d/x", "x")
			for _, target := range []string{"b", "e"} {
				if err := move(at("d"), at(target)); !errors.Is(err, fs.ErrExist) {
					t.Fatalf("folder over %s: %v", target, err)
				}
			}
			if err := move(at("c"), at("f")); err == nil {
				t.Fatal("file over folder")
			}
			want("d/x", "x")
			if err := move(at("d"), at("g")); err != nil {
				t.Fatal(err)
			}
			want("g/x", "x")
			if err := move(at("missing"), at("h")); !errors.Is(err, fs.ErrNotExist) {
				t.Fatalf("missing source: %v", err)
			}
		})
	}
}
