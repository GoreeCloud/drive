// SPDX-License-Identifier: Apache-2.0

package noreplace

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

func rename(oldpath, newpath string) (err error, supported bool) { //nolint:revive // the error is the result, the flag qualifies it
	err = unix.Renameat2(unix.AT_FDCWD, oldpath, unix.AT_FDCWD, newpath, unix.RENAME_NOREPLACE)
	if err == nil {
		return nil, true
	}
	if errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EOPNOTSUPP) {
		return err, false
	}
	return &os.LinkError{Op: "rename", Old: oldpath, New: newpath, Err: err}, true
}
