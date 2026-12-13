// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
	"golang.org/x/sys/unix"
)

const statMask = unix.STATX_BASIC_STATS | unix.STATX_MNT_ID_UNIQUE

// Require the unique kernel mount identity, not merely a device number:
// bind mounts can share a device. No fallback on older kernels.
func descriptorStat(fd int) (unix.Statx_t, error) {
	var s unix.Statx_t
	err := unix.Statx(fd, "", unix.AT_EMPTY_PATH|unix.AT_SYMLINK_NOFOLLOW, statMask, &s)
	if err != nil || s.Mask&statMask != statMask {
		return s, ErrInventory
	}
	return s, nil
}
func rootOpen(path string) (*os.File, unix.Statx_t, error) {
	var s unix.Statx_t
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || path == "/" {
		return nil, s, ErrInventory
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, path, &unix.OpenHow{Flags: unix.O_RDONLY | unix.O_DIRECTORY | unix.O_CLOEXEC | unix.O_NOFOLLOW, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if err != nil {
		return nil, s, ErrInventory
	}
	f := os.NewFile(uintptr(fd), "inventory-root")
	s, err = descriptorStat(fd)
	if err != nil {
		f.Close()
		return nil, s, err
	}
	return f, s, nil
}
func rootIdentity(s unix.Statx_t) string {
	return fmt.Sprintf("linux:%d:%d:%d:%d", s.Mnt_id, s.Dev_major, s.Dev_minor, s.Ino)
}
func sameStat(a, b unix.Statx_t) bool {
	return rootIdentity(a) == rootIdentity(b) && a.Mode == b.Mode && a.Nlink == b.Nlink && a.Size == b.Size && a.Mtime == b.Mtime && a.Ctime == b.Ctime
}

// LocalRootIdentity inspects only the explicitly selected directory. The
// mount identity is runtime evidence, not a persistent volume UUID.
func LocalRootIdentity(path string) (string, error) {
	f, s, err := rootOpen(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	return rootIdentity(s), nil
}

// LocalInventory scans an explicitly enrolled directory, never follows links
// or crosses nested mounts, and checks descriptor metadata before/after reads.
// It is not an atomic snapshot or proof of future pathname stability.
func LocalInventory(ctx context.Context, path, expected string, maxBytes int64) (Inventory, error) {
	if expected == "" || maxBytes < 1 || maxBytes > MaxInventoryBytes {
		return Inventory{}, ErrInventory
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	root, initial, err := rootOpen(path)
	if err != nil {
		return Inventory{}, err
	}
	defer root.Close()
	if rootIdentity(initial) != expected {
		return Inventory{}, ErrInventory
	}
	b := newInventory("local-read-only", expected)
	// Retain bounded metadata, not file descriptors, for a final pass.
	observed := make(map[string]unix.Statx_t)
	var walk func(*os.File, string, unix.Statx_t) error
	walk = func(dir *os.File, prefix string, before unix.Statx_t) error {
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			names, e := dir.Readdirnames(128)
			for _, name := range names {
				if err := ctx.Err(); err != nil {
					return err
				}
				p := name
				if prefix != "" {
					p = prefix + "/" + name
				}
				if err := b.admit(p); err != nil {
					return err
				}
				// Open an inert descriptor first, so a FIFO, device, socket,
				// symlink or substituted path cannot be read as a file.
				fd, err := unix.Openat2(int(dir.Fd()), name, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
				if err != nil {
					return ErrInventory
				}
				err = func() error {
					defer unix.Close(fd)
					st, err := descriptorStat(fd)
					if err != nil || st.Mnt_id != initial.Mnt_id {
						return ErrInventory
					}
					kind := st.Mode & unix.S_IFMT
					if kind != unix.S_IFDIR && kind != unix.S_IFREG {
						return ErrInventory
					}
					if kind == unix.S_IFREG && (st.Nlink != 1 || st.Size > uint64(maxBytes-b.inventory.Bytes)) {
						return ErrInventory
					}
					flags := unix.O_RDONLY | unix.O_CLOEXEC | unix.O_NONBLOCK
					if kind == unix.S_IFDIR {
						flags |= unix.O_DIRECTORY
					}
					// Reopen the exact pinned inode, not the mutable child name.
					readfd, err := unix.Open("/proc/self/fd/"+strconv.Itoa(fd), flags, 0)
					if err != nil {
						return ErrInventory
					}
					f := os.NewFile(uintptr(readfd), "inventory-entry")
					defer f.Close()
					opened, err := descriptorStat(readfd)
					if err != nil || !sameStat(st, opened) {
						return ErrInventory
					}
					if kind == unix.S_IFDIR {
						b.inventory.Directories++
						if err := walk(f, p, st); err != nil {
							return err
						}
					} else {
						limit := maxBytes - b.inventory.Bytes
						if limit == 0 {
							limit = 1
						}
						result, err := driveintegrity.Digest(ctx, f, limit)
						if err != nil || result.Bytes != int64(st.Size) || result.Bytes > maxBytes-b.inventory.Bytes {
							return ErrInventory
						}
						b.inventory.Entries = append(b.inventory.Entries, InventoryEntry{p, result.SHA256, result.Bytes})
						b.inventory.Bytes += result.Bytes
					}
					after, err := descriptorStat(readfd)
					if err != nil || !sameStat(st, after) {
						return ErrInventory
					}
					// Check the name still selects the same inode before leaving.
					current, err := unix.Openat2(int(dir.Fd()), name, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
					if err != nil {
						return ErrInventory
					}
					defer unix.Close(current)
					named, err := descriptorStat(current)
					if err != nil || !sameStat(st, named) {
						return ErrInventory
					}
					observed[p] = st
					return nil
				}()
				if err != nil {
					return err
				}
			}
			if e == io.EOF {
				break
			}
			if e != nil {
				return ErrInventory
			}
		}
		after, err := descriptorStat(int(dir.Fd()))
		if err != nil || !sameStat(before, after) {
			return ErrInventory
		}
		return nil
	}
	if err := walk(root, "", initial); err != nil {
		return Inventory{}, err
	}
	for p, before := range observed {
		if err := ctx.Err(); err != nil {
			return Inventory{}, err
		}
		fd, err := unix.Openat2(int(root.Fd()), p, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
		if err != nil {
			return Inventory{}, ErrInventory
		}
		after, err := descriptorStat(fd)
		unix.Close(fd)
		if err != nil || !sameStat(before, after) {
			return Inventory{}, ErrInventory
		}
	}
	other, current, err := rootOpen(path)
	if err != nil {
		return Inventory{}, err
	}
	defer other.Close()
	if !sameStat(initial, current) {
		return Inventory{}, ErrInventory
	}
	if err := ctx.Err(); err != nil {
		return Inventory{}, err
	}
	return b.finish()
}
