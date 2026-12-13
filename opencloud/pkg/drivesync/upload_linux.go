// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const tusVersion = "1.0.0"
const uploadChunk = 1 << 20

var uploadCapability = regexp.MustCompile(`^/data/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`)
var chunkingName = regexp.MustCompile(`-chunking-\w+-[0-9]+-[0-9]+$`)

func uploadSource(root *os.File, o Operation) (*os.File, unix.Statx_t, error) {
	var st unix.Statx_t
	if !portable(o.Path) || strings.Contains(o.Path, "/") {
		return nil, st, ErrUpload
	}
	fd, e := unix.Openat2(int(root.Fd()), o.Path, &unix.OpenHow{Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_XDEV | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return nil, st, ErrUpload
	}
	defer unix.Close(fd)
	st, e = descriptorStat(fd)
	if e != nil || st.Mode&unix.S_IFMT != unix.S_IFREG || st.Nlink != 1 || st.Size != uint64(o.Size) {
		return nil, st, ErrUpload
	}
	readfd, e := unix.Open("/proc/self/fd/"+strconv.Itoa(fd), unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if e != nil {
		return nil, st, ErrUpload
	}
	f := os.NewFile(uintptr(readfd), "upload-source")
	opened, e := descriptorStat(readfd)
	if e != nil || !sameStat(st, opened) {
		f.Close()
		return nil, st, ErrUpload
	}
	return f, st, nil
}
func sourceStillNamed(root *os.File, source *os.File, before unix.Statx_t, o Operation) bool {
	current, e := descriptorStat(int(source.Fd()))
	if e != nil || !sameStat(before, current) {
		return false
	}
	f, named, e := uploadSource(root, o)
	if e != nil {
		return false
	}
	defer f.Close()
	return sameStat(before, named)
}
func uploadResponse(ctx context.Context, r *remoteReader, path, method string, body []byte, auth bool, headers map[string]string) (*http.Response, error) {
	req, e := http.NewRequestWithContext(ctx, method, r.origin+path, bytes.NewReader(body))
	if e != nil {
		return nil, ErrUpload
	}
	// Never give the transport a replayable mutation body.
	req.GetBody = nil
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-store")
	if auth {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, e := r.client.Do(req)
	if e != nil {
		return nil, ErrUpload
	}
	if resp.Uncompressed || len(resp.Header.Values("Content-Encoding")) > 1 || (resp.Header.Get("Content-Encoding") != "" && resp.Header.Get("Content-Encoding") != "identity") {
		resp.Body.Close()
		return nil, ErrUpload
	}
	return resp, nil
}
func initiateUpload(ctx context.Context, r *remoteReader, p SyncProfile, o Operation) (string, error) {
	body, e := json.Marshal(map[string]any{"item": map[string]any{"name": o.Path, "fileSize": o.Size, "@microsoft.graph.conflictBehavior": "fail"}})
	if e != nil {
		return "", ErrUpload
	}
	path := "/graph/v1.0/drives/" + url.PathEscape(p.Space) + "/items/" + url.PathEscape(p.RemoteRoot) + "/createUploadSession"
	resp, e := uploadResponse(ctx, r, path, http.MethodPost, body, true, map[string]string{"Content-Type": "application/json", "Accept": "application/json", "If-None-Match": "*"})
	if e != nil {
		return "", e
	}
	defer resp.Body.Close()
	media, _, e := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if resp.StatusCode != 200 || len(resp.Header.Values("Content-Type")) != 1 || e != nil || media != "application/json" {
		return "", ErrUpload
	}
	raw, e := io.ReadAll(io.LimitReader(resp.Body, 16385))
	if e != nil || len(raw) > 16384 || !utf8.Valid(raw) {
		return "", ErrUpload
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	v, e := uniqueJSON(d, 0)
	if e != nil {
		return "", ErrUpload
	}
	if _, e = d.Token(); e != io.EOF {
		return "", ErrUpload
	}
	obj, ok := v.(map[string]any)
	if !ok || len(obj) != 3 || obj["protocol"] != "tus" || obj["uploadLength"] != json.Number(strconv.FormatInt(o.Size, 10)) {
		return "", ErrUpload
	}
	cap, ok := obj["uploadUrl"].(string)
	if !ok || len(cap) > 8198 || !uploadCapability.MatchString(cap) {
		return "", ErrUpload
	}
	return cap, nil
}
func exactHeader(resp *http.Response, key, value string) bool {
	return len(resp.Header.Values(key)) == 1 && resp.Header.Get(key) == value
}
func transferUpload(ctx context.Context, r *remoteReader, cap string, o Operation, content []byte, previous map[string]bool, guard func() bool, checkpoint func(string, int64, int64, string) error) (string, error) {
	if !guard() {
		return "", ErrUpload
	}
	head, e := uploadResponse(ctx, r, cap, http.MethodHead, nil, false, map[string]string{"Tus-Resumable": tusVersion})
	if e != nil {
		return "", e
	}
	ok := head.StatusCode == 200 && exactHeader(head, "Tus-Resumable", tusVersion) && exactHeader(head, "Upload-Length", strconv.FormatInt(o.Size, 10)) && exactHeader(head, "Upload-Offset", "0")
	head.Body.Close()
	if !ok {
		return "", ErrUpload
	}
	if checkpoint != nil && checkpoint("ready", 0, 0, "") != nil {
		return "", ErrUpload
	}
	id := ""
	for start := 0; start < len(content); {
		if !guard() {
			return "", ErrUpload
		}
		end := min(start+uploadChunk, len(content))
		if checkpoint != nil && checkpoint("patch-pending", int64(start), int64(end), id) != nil {
			return "", ErrUpload
		}
		resp, e := uploadResponse(ctx, r, cap, http.MethodPatch, content[start:end], false, map[string]string{"Tus-Resumable": tusVersion, "Upload-Offset": strconv.Itoa(start), "Content-Type": "application/offset+octet-stream"})
		if e != nil {
			return "", e
		}
		next := resp.Header.Get("OC-FileId")
		valid := resp.StatusCode == 204 && exactHeader(resp, "Tus-Resumable", tusVersion) && exactHeader(resp, "Upload-Offset", strconv.Itoa(end)) && exactHeader(resp, "OC-FileId", next) && goodID(r.space, next) && next != r.space && !previous[next] && (id == "" || id == next)
		resp.Body.Close()
		if !valid {
			return "", ErrUpload
		}
		phase := "acknowledged"
		if end == len(content) {
			phase = "final-acknowledged"
		}
		if checkpoint != nil && checkpoint(phase, int64(end), int64(end), next) != nil {
			return "", ErrUpload
		}
		id = next
		start = end
	}
	if id == "" {
		return "", ErrUpload
	}
	return id, nil
}

func (j *Journal) RunDevelopmentUpload(ctx context.Context, token string, id int) (OperationQueue, error) {
	transport := newRemoteTransport()
	defer transport.CloseIdleConnections()
	return j.runDevelopmentUpload(ctx, token, id, transport)
}
func (j *Journal) runDevelopmentUpload(ctx context.Context, token string, id int, transport http.RoundTripper) (OperationQueue, error) {
	if j.version < 4 || !developmentOrigin(j.profile.Origin) || !goodToken(token) || id < 1 || (j.version < 5 && id != 1) {
		return OperationQueue{}, ErrUpload
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || (j.version < 5 && len(q.Operations) != 1) || !j.readyOperation(q, id) || q.Operations[id-1].Action != "upload-create" || q.Operations[id-1].Size < 1 || q.Operations[id-1].Size > MaxDevelopmentUploadBytes || chunkingName.MatchString(q.Operations[id-1].Path) {
		return OperationQueue{}, ErrUpload
	}
	root, initial, e := downloadRoot(j.profile)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	defer root.Close()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	o, e := j.claimOperation(ctx, token, id)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	source, st, e := uploadSource(root, o)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	defer source.Close()
	content, e := io.ReadAll(io.LimitReader(source, o.Size+1))
	defer clear(content)
	if e != nil || int64(len(content)) != o.Size || digestBytes(content) != o.SHA256 {
		return OperationQueue{}, ErrUpload
	}
	guard := func() bool {
		return ctx.Err() == nil && checkDownloadRoot(j.profile, root, initial, true) == nil && sourceStillNamed(root, source, st, o)
	}
	a, b, e := j.observations(ctx, token)
	if e != nil || !flatInventory(a, b) {
		return OperationQueue{}, ErrUpload
	}
	plan, e := j.ReadPlan(ctx)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	if j.checkExpectedObservations(ctx, root, q, plan, a, b) != nil {
		return OperationQueue{}, ErrUpload
	}
	src, found := entryAt(a.Entries, o.Path)
	if !found || src.SHA256 != o.SHA256 || src.Size != o.Size {
		return OperationQueue{}, ErrUpload
	}
	if _, found = entryAt(b.Entries, o.Path); found || !guard() {
		return OperationQueue{}, ErrUpload
	}
	previous := map[string]bool{j.profile.RemoteRoot: true}
	for _, r := range b.Resources {
		previous[r.ID] = true
	}
	r := downloadReader(j.profile, token, transport)
	var progress UploadProgress
	var checkpoint func(string, int64, int64, string) error
	if j.version == 7 {
		progress = UploadProgress{Operation: id, Binding: progressBinding(q, o), Total: o.Size, SourceIdentity: rootIdentity(st), Phase: "initiation-pending"}
		if e = j.writeUploadProgress(ctx, UploadProgress{}, progress); e != nil {
			return OperationQueue{}, ErrUpload
		}
		checkpoint = func(phase string, offset, pending int64, remoteID string) error {
			next := progress
			next.Phase = phase
			next.Acknowledged = offset
			next.PendingEnd = pending
			next.RemoteID = remoteID
			if e := j.writeUploadProgress(ctx, progress, next); e != nil {
				return e
			}
			progress = next
			return nil
		}
	}
	cap, e := initiateUpload(ctx, r, j.profile, o)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	if j.version == 7 {
		next := progress
		next.Phase = "session-issued"
		next.CapabilitySHA256 = digestBytes([]byte(cap))
		if e = j.writeUploadProgress(ctx, progress, next); e != nil {
			return OperationQueue{}, ErrUpload
		}
		progress = next
	}
	remoteID, e := transferUpload(ctx, r, cap, o, content, previous, guard, checkpoint)
	if e != nil {
		return OperationQueue{}, ErrUpload
	}
	var retained *UploadProgress
	if j.version == 7 {
		retained = &progress
	}
	return j.confirmUpload(ctx, token, q, o, root, st, plan, remoteID, guard, retained)
}
func (j *Journal) confirmUpload(ctx context.Context, token string, q OperationQueue, o Operation, root *os.File, st unix.Statx_t, plan JournalPlan, remoteID string, guard func() bool, retained *UploadProgress) (OperationQueue, error) {
	id := o.ID
	// Independently enumerate and conditionally hash the published object,
	// and require that it is the only change to the original remote view.
	local, remote, e := j.observations(ctx, token)
	if e != nil || !flatInventory(local, remote) {
		return OperationQueue{}, ErrUpload
	}
	f, ok := entryAt(remote.Entries, o.Path)
	rec, found := resourceAt(remote, o.Path)
	if !ok || !found || f.SHA256 != o.SHA256 || f.Size != o.Size || rec.Folder || rec.ID != remoteID || rec.Size != o.Size || !tagPattern.MatchString(rec.ETag) || remote.Bytes < o.Size {
		return OperationQueue{}, ErrUpload
	}
	prior, e := j.ReadQueue(ctx)
	if e != nil || len(prior.Operations) != len(q.Operations) || prior.Operations[id-1] != o {
		return OperationQueue{}, ErrUpload
	}
	next := prior
	next.Operations = append([]Operation{}, prior.Operations...)
	next.Operations[id-1].State = "verified"
	next.Operations[id-1].Observation = ""
	next.Operations[id-1].UploadReceipt = &UploadReceipt{LocalRootIdentity: j.profile.LocalIdentity, LocalFileIdentity: rootIdentity(st), RemoteID: remoteID, RemoteETag: rec.ETag, SHA256: f.SHA256, Bytes: f.Size}
	if j.checkExpectedObservations(ctx, root, next, plan, local, remote) != nil || !guard() {
		return OperationQueue{}, ErrUpload
	}
	if e = j.storeQueueTransaction(ctx, prior, next, false, retained); e != nil {
		return OperationQueue{}, ErrUpload
	}
	done, e := j.ReadQueue(ctx)
	if e != nil || done.Operations[id-1].State != "verified" {
		return OperationQueue{}, ErrUpload
	}
	return done, nil
}
