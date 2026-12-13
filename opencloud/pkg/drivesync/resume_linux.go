// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
	"golang.org/x/sys/unix"
)

const resumeTimeout = 5 * time.Minute

func progressBinding(q OperationQueue, o Operation) string {
	raw, _ := json.Marshal([]any{q.ProfileSHA256, q.PlanSHA256, q.Generation, o.ID, o.Path, o.Action, o.RemoteID, o.RemoteETag, o.Size, o.SHA256})
	return digestBytes(raw)
}
func (j *Journal) readDownloadProgress(ctx context.Context) (DownloadProgress, []byte, error) {
	if j.version != 6 {
		return DownloadProgress{}, nil, ErrResume
	}
	q, e := j.queue(ctx)
	if e != nil {
		return DownloadProgress{}, nil, ErrResume
	}
	var count int
	if j.db.QueryRowContext(ctx, "SELECT count(*) FROM download_chunks").Scan(&count) != nil || count > 32 {
		return DownloadProgress{}, nil, ErrResume
	}
	if count == 0 {
		return DownloadProgress{}, nil, nil
	}
	// Only the next unverified operation may own partial bytes.
	var o Operation
	for _, candidate := range q.Operations {
		if candidate.State != "verified" {
			o = candidate
			break
		}
	}
	if o.Action != "download-create" || o.Size < 1 || o.Size > MaxDevelopmentDownloadBytes {
		return DownloadProgress{}, nil, ErrResume
	}
	binding := progressBinding(q, o)
	content := make([]byte, 0, int(o.Size))
	rows, e := j.db.QueryContext(ctx, "SELECT idx,binding,data,digest FROM download_chunks WHERE length(data) BETWEEN 1 AND ? AND length(binding)=64 AND length(digest)=64 ORDER BY idx", rangeChunk)
	if e != nil {
		return DownloadProgress{}, nil, ErrResume
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var idx int
		var key, hash string
		var b []byte
		if rows.Scan(&idx, &key, &b, &hash) != nil || idx != n || key != binding || int64(len(b)) != min(int64(rangeChunk), o.Size-int64(len(content))) || digestBytes(b) != hash {
			return DownloadProgress{}, nil, ErrResume
		}
		content = append(content, b...)
		n++
	}
	if rows.Err() != nil || n != count || int64(len(content)) > o.Size {
		return DownloadProgress{}, nil, ErrResume
	}
	return DownloadProgress{o.ID, int64(len(content)), o.Size, n}, content, nil
}
func (j *Journal) DownloadProgress(ctx context.Context) (DownloadProgress, error) {
	p, b, e := j.readDownloadProgress(ctx)
	clear(b)
	return p, e
}
func rangeRead(ctx context.Context, r *remoteReader, o Operation, start, end int64) ([]byte, error) {
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, r.origin+"/dav/spaces/"+url.PathEscape(o.RemoteID), nil)
	if e != nil {
		return nil, ErrResume
	}
	req.Header.Set("Authorization", "Bearer "+r.token)
	req.Header.Set("Accept", "application/octet-stream")
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-store")
	req.Header.Set("If-Match", o.RemoteETag)
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	resp, e := r.client.Do(req)
	if e != nil {
		return nil, ErrResume
	}
	defer resp.Body.Close()
	if resp.StatusCode != 206 || resp.Uncompressed || len(resp.Header.Values("Content-Encoding")) > 1 || (resp.Header.Get("Content-Encoding") != "" && resp.Header.Get("Content-Encoding") != "identity") || !exactHeader(resp, "OC-FileId", o.RemoteID) || !exactHeader(resp, "ETag", o.RemoteETag) || !exactHeader(resp, "Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, o.Size)) || resp.ContentLength != end-start+1 {
		return nil, ErrResume
	}
	if len(resp.Header.Values("Content-Type")) > 1 {
		return nil, ErrResume
	}
	if value := resp.Header.Get("Content-Type"); value != "" {
		media, _, e := mime.ParseMediaType(value)
		if e != nil || strings.HasPrefix(media, "multipart/") {
			return nil, ErrResume
		}
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, end-start+2))
	if e != nil || int64(len(b)) != end-start+1 {
		return nil, ErrResume
	}
	return b, nil
}
func (j *Journal) RunResumableDownload(ctx context.Context, token string, id int) (OperationQueue, error) {
	transport := newRemoteTransport()
	defer transport.CloseIdleConnections()
	return j.runResumableDownload(ctx, token, id, transport)
}
func (j *Journal) runResumableDownload(ctx context.Context, token string, id int, transport http.RoundTripper) (OperationQueue, error) {
	if j.version != 6 || !developmentOrigin(j.profile.Origin) || !goodToken(token) {
		return OperationQueue{}, ErrResume
	}
	q, e := j.ReadQueue(ctx)
	if e != nil || !j.readyOperation(q, id) {
		return OperationQueue{}, ErrResume
	}
	o := q.Operations[id-1]
	if o.Action != "download-create" || o.Size < 1 || o.Size > MaxDevelopmentDownloadBytes {
		return OperationQueue{}, ErrResume
	}
	root, st, e := downloadRoot(j.profile)
	if e != nil {
		return OperationQueue{}, ErrResume
	}
	defer root.Close()
	ctx, cancel := context.WithTimeout(ctx, resumeTimeout)
	defer cancel()
	p, content, e := j.readDownloadProgress(ctx)
	if e != nil || (p.Bytes != 0 && p.Operation != id) {
		return OperationQueue{}, ErrResume
	}
	defer func() { clear(content) }()
	plan, e := j.ReadPlan(ctx)
	if e != nil {
		return OperationQueue{}, ErrResume
	}
	a, b, e := j.observations(ctx, token)
	if e != nil || j.checkExpectedObservations(ctx, root, q, plan, a, b) != nil || checkDownloadRoot(j.profile, root, st, true) != nil {
		return OperationQueue{}, ErrResume
	}
	r := downloadReader(j.profile, token, transport)
	binding := progressBinding(q, o)
	for int64(len(content)) < o.Size {
		start := int64(len(content))
		end := min(start+rangeChunk, o.Size) - 1
		if ctx.Err() != nil || checkDownloadRoot(j.profile, root, st, true) != nil {
			return OperationQueue{}, ErrResume
		}
		chunk, e := rangeRead(ctx, r, o, start, end)
		if e != nil {
			return OperationQueue{}, ErrResume
		}
		if _, e = j.db.ExecContext(ctx, "INSERT INTO download_chunks VALUES(?,?,?,?)", p.Chunks, binding, chunk, digestBytes(chunk)); e != nil {
			return OperationQueue{}, ErrResume
		}
		content = append(content, chunk...)
		clear(chunk)
		p.Chunks++
	}
	if digestBytes(content) != o.SHA256 {
		return OperationQueue{}, ErrResume
	}
	// Re-read durable bytes before staging, then use the established claim,
	// fresh observation and atomic non-replacing publication boundary.
	p, durable, e := j.readDownloadProgress(ctx)
	defer clear(durable)
	if e != nil || p.Bytes != o.Size || !bytes.Equal(content, durable) {
		return OperationQueue{}, ErrResume
	}
	stage := func(ctx context.Context, root *os.File, op Operation, _ *remoteReader) (*os.File, error) {
		fd, e := unix.Openat(int(root.Fd()), ".", unix.O_TMPFILE|unix.O_RDWR|unix.O_CLOEXEC, 0600)
		if e != nil {
			return nil, ErrResume
		}
		f := os.NewFile(uintptr(fd), "resumed-download")
		ok := false
		defer func() {
			if !ok {
				f.Close()
			}
		}()
		if f.Chmod(0600) != nil {
			return nil, ErrResume
		}
		result, e := driveintegrity.Verify(ctx, io.TeeReader(bytes.NewReader(durable), f), op.Size, op.SHA256)
		if e != nil || result.Bytes != op.Size || f.Sync() != nil {
			return nil, ErrResume
		}
		ok = true
		return f, nil
	}
	return j.executeDownload(ctx, token, id, transport, stage, true)
}
