// SPDX-License-Identifier: Apache-2.0

// Package noreplace renames files and folders without ever replacing an item
// that has the new name, also if it appears at the same moment.
package noreplace

import (
	"errors"
	"io/fs"
	"os"
)

// Rename moves oldpath to newpath. It fails with an error matching fs.ErrExist
// if newpath exists; both items are then unchanged.
func Rename(oldpath, newpath string) error {
	err, supported := rename(oldpath, newpath)
	if supported {
		return err
	}
	return fallback(oldpath, newpath)
}

// RenameAtomic requires a single kernel no-replace rename operation. It
// returns errors.ErrUnsupported if the filesystem cannot provide one.
// It never falls back to a separate link/unlink or check/rename sequence.
// This protects destination absence only, not source identity or revision.
func RenameAtomic(oldpath, newpath string) error {
	err, supported := rename(oldpath, newpath)
	if !supported {
		return &os.LinkError{Op: "rename", Old: oldpath, New: newpath, Err: errors.ErrUnsupported}
	}
	return err
}

// fallback serves file systems without an exclusive rename, such as NFS. A hard
// link fails if the name is taken. Folders cannot be linked, but rename() itself
// refuses to put a folder in place of a file or of a folder with content.
func fallback(oldpath, newpath string) error {
	info, err := os.Lstat(oldpath)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		if err := os.Link(oldpath, newpath); err != nil {
			return err
		}
		return os.Remove(oldpath)
	}
	if _, err := os.Lstat(newpath); err == nil {
		return &os.LinkError{Op: "rename", Old: oldpath, New: newpath, Err: fs.ErrExist}
	}
	return os.Rename(oldpath, newpath)
}
