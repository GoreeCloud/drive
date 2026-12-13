// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
	"golang.org/x/sys/unix"
)

var localIDPattern = regexp.MustCompile(`^linux:[0-9]{1,20}:[0-9]{1,10}:[0-9]{1,10}:[0-9]{1,20}$`)

func validLocalFileIdentity(id string) bool { return localIDPattern.MatchString(id) }
func developmentOrigin(origin string) bool {
	if !goodOrigin(origin) {
		return false
	}
	u, e := url.Parse(origin)
	return e == nil && (u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")
}
func downloadRoot(p SyncProfile) (*os.File, unix.Statx_t, error) {
	root, st, e := rootOpen(p.LocalRoot)
	if e != nil {
		return nil, st, ErrTransfer
	}
	if st.Uid != uint32(os.Geteuid()) || st.Mode&07777 != 0700 || rootIdentity(st) != p.LocalIdentity {
		root.Close()
		return nil, st, ErrTransfer
	}
	return root, st, nil
}
func checkDownloadRoot(p SyncProfile, root *os.File, before unix.Statx_t, unchanged bool) error {
	current, st, e := downloadRoot(p)
	if e != nil {
		return ErrTransfer
	}
	defer current.Close()
	pinned, e := descriptorStat(int(root.Fd()))
	if e != nil || !sameStat(st, pinned) || rootIdentity(st) != rootIdentity(before) || (unchanged && !sameStat(before, st)) {
		return ErrTransfer
	}
	return nil
}
func downloadReader(p SyncProfile, token string, transport http.RoundTripper) *remoteReader {
	return &remoteReader{client: &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, origin: p.Origin, space: p.Space, token: token}
}

// Stage one conditional GET directly into an unnamed inode. No named partial
// files exist; there is no fallback to a weaker publication mechanism.
func stageDownload(ctx context.Context, root *os.File, o Operation, r *remoteReader) (*os.File, error) {
	fd, e := unix.Openat(int(root.Fd()), ".", unix.O_TMPFILE|unix.O_RDWR|unix.O_CLOEXEC, 0600)
	if e != nil {
		return nil, ErrTransfer
	}
	f := os.NewFile(uintptr(fd), "unnamed-download")
	ok := false
	defer func() {
		if !ok {
			f.Close()
		}
	}()
	if e = f.Chmod(0600); e != nil {
		return nil, ErrTransfer
	}
	resp, e := r.get(ctx, "/dav/spaces/"+url.PathEscape(o.RemoteID), "application/octet-stream", o.RemoteETag)
	if e != nil {
		return nil, ErrTransfer
	}
	defer resp.Body.Close()
	if len(resp.Header.Values("OC-FileId")) != 1 || resp.Header.Get("OC-FileId") != o.RemoteID || len(resp.Header.Values("ETag")) != 1 || resp.Header.Get("ETag") != o.RemoteETag || len(resp.Header.Values("Content-Range")) != 0 || resp.ContentLength != o.Size {
		return nil, ErrTransfer
	}
	limit := o.Size
	if limit == 0 {
		limit = 1
	}
	result, e := driveintegrity.Verify(ctx, io.TeeReader(resp.Body, f), limit, o.SHA256)
	if e != nil || result.Bytes != o.Size || f.Sync() != nil {
		return nil, ErrTransfer
	}
	st, e := descriptorStat(fd)
	if e != nil || st.Nlink != 0 || st.Mode&unix.S_IFMT != unix.S_IFREG || st.Mode&07777 != 0600 || st.Uid != uint32(os.Geteuid()) || st.Size != uint64(o.Size) {
		return nil, ErrTransfer
	}
	ok = true
	return f, nil
}

// Publish the pinned unnamed inode with the kernel's atomic no-replace
// link operation. Never unlink a published name even after a later error.
func publishDownload(root, staged *os.File, name string) error {
	if !portable(name) || strings.Contains(name, "/") {
		return ErrTransfer
	}
	fd := int(staged.Fd())
	st, e := descriptorStat(fd)
	if e != nil || st.Nlink != 0 {
		return ErrTransfer
	}
	// The procfs descriptor form is supported for unprivileged O_TMPFILE.
	// AT_SYMLINK_FOLLOW resolves only the locally constructed fd reference.
	if unix.Linkat(unix.AT_FDCWD, "/proc/self/fd/"+strconv.Itoa(fd), int(root.Fd()), name, unix.AT_SYMLINK_FOLLOW) != nil {
		return ErrTransfer
	}
	if staged.Sync() != nil || root.Sync() != nil {
		return ErrTransfer
	}
	return nil
}
func verifyPublication(ctx context.Context, p SyncProfile, root, staged *os.File, o Operation) (DownloadReceipt, error) {
	fd, e := unix.Openat2(int(root.Fd()), o.Path, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return DownloadReceipt{}, ErrTransfer
	}
	defer unix.Close(fd)
	st, e := descriptorStat(fd)
	if e != nil {
		return DownloadReceipt{}, ErrTransfer
	}
	original, e := descriptorStat(int(staged.Fd()))
	if e != nil || !sameStat(st, original) || st.Nlink != 1 || st.Mode&unix.S_IFMT != unix.S_IFREG || st.Mode&07777 != 0600 || st.Size != uint64(o.Size) || st.Uid != uint32(os.Geteuid()) {
		return DownloadReceipt{}, ErrTransfer
	}
	readfd, e := unix.Open("/proc/self/fd/"+strconv.Itoa(fd), unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if e != nil {
		return DownloadReceipt{}, ErrTransfer
	}
	f := os.NewFile(uintptr(readfd), "published-download")
	defer f.Close()
	before, e := descriptorStat(readfd)
	if e != nil || !sameStat(before, st) {
		return DownloadReceipt{}, ErrTransfer
	}
	limit := o.Size
	if limit == 0 {
		limit = 1
	}
	result, e := driveintegrity.Verify(ctx, f, limit, o.SHA256)
	if e != nil || result.Bytes != o.Size {
		return DownloadReceipt{}, ErrTransfer
	}
	after, e := descriptorStat(readfd)
	if e != nil || !sameStat(before, after) {
		return DownloadReceipt{}, ErrTransfer
	}
	current, e := unix.Openat2(int(root.Fd()), o.Path, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return DownloadReceipt{}, ErrTransfer
	}
	named, e := descriptorStat(current)
	unix.Close(current)
	if e != nil || !sameStat(before, named) {
		return DownloadReceipt{}, ErrTransfer
	}
	return DownloadReceipt{LocalRootIdentity: p.LocalIdentity, LocalFileIdentity: rootIdentity(st), SHA256: result.SHA256, Bytes: result.Bytes}, nil
}

// RunDevelopmentDownload is deliberately limited to one operation in a
// schema-three, literal-loopback profile. There is no general sync dispatcher.
func (j *Journal) RunDevelopmentDownload(ctx context.Context, token string, id int) (OperationQueue, error) {
	transport := newRemoteTransport()
	defer transport.CloseIdleConnections()
	return j.runDevelopmentDownload(ctx, token, id, transport)
}
func (j *Journal) runDevelopmentDownload(ctx context.Context, token string, id int, transport http.RoundTripper) (OperationQueue, error) {
	if j.version >= 6 {
		if p, _, e := j.readDownloadProgress(ctx); e != nil || p.Bytes != 0 {
			return OperationQueue{}, ErrTransfer
		}
	}
	return j.executeDownload(ctx, token, id, transport, stageDownload, false)
}

type downloadStager func(context.Context, *os.File, Operation, *remoteReader) (*os.File, error)

func (j *Journal) executeDownload(ctx context.Context, token string, id int, transport http.RoundTripper, stage downloadStager, cleanup bool) (OperationQueue, error) {

	if j.version < 3 || !developmentOrigin(j.profile.Origin) || !goodToken(token) || id < 1 || (j.version < 5 && id != 1) {
		return OperationQueue{}, ErrTransfer
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || (j.version < 5 && len(q.Operations) != 1) || !j.readyOperation(q, id) || q.Operations[id-1].Action != "download-create" || q.Operations[id-1].Size > MaxDevelopmentDownloadBytes {
		return OperationQueue{}, ErrTransfer
	}
	root, initial, e := downloadRoot(j.profile)
	if e != nil {
		return OperationQueue{}, e
	}
	defer root.Close()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	o, e := j.claimOperation(ctx, token, id)
	if e != nil {
		return OperationQueue{}, ErrTransfer
	}
	// A failure after claim remains in-flight until the next exclusive open
	// fences it as interrupted. No error path removes a published file.
	if e = checkDownloadRoot(j.profile, root, initial, true); e != nil {
		return OperationQueue{}, ErrTransfer
	}
	r := downloadReader(j.profile, token, transport)
	staged, e := stage(ctx, root, o, r)
	if e != nil {
		return OperationQueue{}, ErrTransfer
	}
	defer staged.Close()
	// Require the same complete observed inventories immediately before
	// publication; this also repeats the authenticated actor check.
	a, b, e := j.observations(ctx, token)
	if e != nil || !flatInventory(a, b) {
		return OperationQueue{}, ErrTransfer
	}
	plan, e := j.ReadPlan(ctx)
	if e != nil {
		return OperationQueue{}, ErrTransfer
	}
	if j.checkExpectedObservations(ctx, root, q, plan, a, b) != nil {
		return OperationQueue{}, ErrTransfer
	}
	src, found := entryAt(b.Entries, o.Path)
	rec, foundRec := resourceAt(b, o.Path)
	if !found || !foundRec || src.SHA256 != o.SHA256 || src.Size != o.Size || rec.Folder || rec.ID != o.RemoteID || rec.ETag != o.RemoteETag || rec.Size != o.Size {
		return OperationQueue{}, ErrTransfer
	}
	if ctx.Err() != nil || checkDownloadRoot(j.profile, root, initial, true) != nil {
		return OperationQueue{}, ErrTransfer
	}
	if e = publishDownload(root, staged, o.Path); e != nil {
		return OperationQueue{}, ErrTransfer
	}
	receipt, e := verifyPublication(ctx, j.profile, root, staged, o)
	if e != nil || checkDownloadRoot(j.profile, root, initial, false) != nil || ctx.Err() != nil {
		return OperationQueue{}, ErrTransfer
	}
	// Verify the current named inode independently and persist an exact
	// historical receipt under the existing queue compare-and-swap fence.
	prior, e := j.ReadQueue(ctx)
	if e != nil || len(prior.Operations) != len(q.Operations) || prior.Operations[id-1] != o {
		return OperationQueue{}, ErrTransfer
	}
	next := prior
	next.Operations = append([]Operation{}, prior.Operations...)
	next.Operations[id-1].State = "verified"
	next.Operations[id-1].Receipt = &receipt
	if e = j.storeQueueWithCleanup(ctx, prior, next, cleanup); e != nil {
		return OperationQueue{}, ErrTransfer
	}
	done, e := j.ReadQueue(ctx)
	if e != nil || done.Operations[id-1].State != "verified" {
		return OperationQueue{}, ErrTransfer
	}
	return done, nil
}
