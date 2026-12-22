// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
)

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9._~+/-]+={0,2}$`)
var idPart = regexp.MustCompile(`^[A-Za-z0-9_.@+-]{1,255}$`)
var continuationPattern = regexp.MustCompile(`^gc-page-size=200&gc-page-token=([1-9][0-9]{0,3})\.([0-9a-f]{64})$`)
var tagPattern = regexp.MustCompile(`^"[!#-~]{1,512}"$`)

type RemoteResource struct {
	Path   string `json:"path"`
	ID     string `json:"id"`
	ETag   string `json:"etag"`
	Folder bool   `json:"folder"`
	Size   int64  `json:"size"`
}

func goodToken(token string) bool {
	return len(strings.TrimRight(token, "=")) <= 8192 && len(token) <= 8194 && tokenPattern.MatchString(token)
}
func goodPart(p string) bool { return idPart.MatchString(p) && p != "." && p != ".." }
func goodSpace(s string) bool {
	p := strings.Split(s, "$")
	return len(p) == 2 && goodPart(p[0]) && goodPart(p[1])
}
func goodID(space, id string) bool {
	if id == space {
		return true
	}
	return len(id) <= 512 && strings.HasPrefix(id, space+"!") && goodPart(strings.TrimPrefix(id, space+"!"))
}

// ReadToken accepts a bounded bearer from a caller-owned private stdin.
// No credentials are accepted in command arguments or returned in errors.
func ReadToken(r io.Reader) (string, error) {
	b, e := io.ReadAll(io.LimitReader(r, 8196))
	if e != nil || len(b) > 8195 {
		return "", ErrInventory
	}
	token := strings.TrimSuffix(string(b), "\n")
	if !goodToken(token) {
		return "", ErrInventory
	}
	return token, nil
}

func newRemoteTransport() *http.Transport {
	return &http.Transport{Proxy: nil, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, DisableCompression: true, MaxIdleConns: 2, IdleConnTimeout: 10 * time.Second, TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 10 * time.Second}
}
func RemoteInventory(ctx context.Context, origin, space, root, token string, maxBytes int64) (Inventory, error) {
	transport := newRemoteTransport()
	defer transport.CloseIdleConnections()
	return remoteInventory(ctx, origin, space, root, token, maxBytes, transport)
}
func goodOrigin(origin string) bool {
	u, e := url.Parse(origin)
	return e == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.Opaque == "" && u.Path == "" && u.RawPath == "" && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" && u.String() == origin
}

type remoteReader struct {
	client               *http.Client
	origin, space, token string
	metadataBytes        int
}

func remoteInventory(ctx context.Context, origin, space, root, token string, maxBytes int64, transport http.RoundTripper) (Inventory, error) {
	return remoteInventoryForActor(ctx, origin, space, root, token, "", maxBytes, transport)
}
func remoteInventoryForActor(ctx context.Context, origin, space, root, token, actor string, maxBytes int64, transport http.RoundTripper) (Inventory, error) {
	if !goodOrigin(origin) || !goodSpace(space) || !goodID(space, root) || !goodToken(token) || maxBytes < 1 || maxBytes > MaxInventoryBytes {
		return Inventory{}, ErrInventory
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	rr := remoteReader{client: &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, origin: origin, space: space, token: token}
	checkActor := func() error {
		if actor == "" {
			return nil
		}
		obj, e := rr.object(ctx, "/graph/v1.0/me")
		if e != nil || obj["id"] != actor {
			return ErrInventory
		}
		return nil
	}
	if err := checkActor(); err != nil {
		return Inventory{}, err
	}
	identity := origin + "|" + space + "|" + root
	b := newInventory("remote-read-only", identity)
	base := "/graph/v1.0/drives/" + url.PathEscape(space) + "/items/"
	rootPath := base + url.PathEscape(root)
	rootRecord, err := rr.item(ctx, rootPath)
	if err != nil || rootRecord.ID != root || !rootRecord.Folder {
		return Inventory{}, ErrInventory
	}
	seen := map[string]bool{root: true}
	type folderList struct {
		path    string
		records []RemoteResource
	}
	lists := []folderList{}
	var walk func(string, string) error
	walk = func(parent, prefix string) error {
		path := base + url.PathEscape(parent) + "/children"
		records, err := rr.children(ctx, path)
		if err != nil {
			return err
		}
		lists = append(lists, folderList{path, records})
		for _, record := range records {
			if err := ctx.Err(); err != nil {
				return err
			}
			if seen[record.ID] {
				return ErrInventory
			}
			seen[record.ID] = true
			p := record.Path
			if prefix != "" {
				p = prefix + "/" + p
			}
			if err := b.admit(p); err != nil {
				return err
			}
			record.Path = p
			b.inventory.Resources = append(b.inventory.Resources, record)
			if record.Folder {
				b.inventory.Directories++
				if err := walk(record.ID, p); err != nil {
					return err
				}
			} else {
				if record.Size > maxBytes-b.inventory.Bytes {
					return ErrInventory
				}
				digest, err := rr.hash(ctx, record)
				if err != nil {
					return err
				}
				b.inventory.Entries = append(b.inventory.Entries, InventoryEntry{p, digest, record.Size})
				b.inventory.Bytes += record.Size
			}
		}
		return nil
	}
	if err := walk(root, ""); err != nil {
		return Inventory{}, err
	}
	// Repeat every folder listing, including empty ones, after content reads.
	// This detects observed metadata changes but is not an atomic snapshot.
	for _, prior := range lists {
		current, err := rr.children(ctx, prior.path)
		if err != nil || !reflect.DeepEqual(prior.records, current) {
			return Inventory{}, ErrInventory
		}
	}
	final, err := rr.item(ctx, rootPath)
	if err != nil || final != rootRecord {
		return Inventory{}, ErrInventory
	}
	if err := ctx.Err(); err != nil {
		return Inventory{}, err
	}
	if err := checkActor(); err != nil {
		return Inventory{}, err
	}
	return b.finish()
}

// The backend finishes uploads asynchronously and answers 425 until the content
// is published. Reads wait a bounded time for it; they never write.
const maxProcessingWaits = 20

var processingDelay = 500 * time.Millisecond

func (r *remoteReader) get(ctx context.Context, path, accept, tag string) (*http.Response, error) {
	for wait := 0; ; wait++ {
		resp, e := r.getOnce(ctx, path, accept, tag)
		if e != nil {
			return nil, e
		}
		if resp.StatusCode == http.StatusOK {
			return resp, nil
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusTooEarly || wait >= maxProcessingWaits {
			return nil, ErrInventory
		}
		select {
		case <-ctx.Done():
			return nil, ErrInventory
		case <-time.After(processingDelay):
		}
	}
}

func (r *remoteReader) getOnce(ctx context.Context, path, accept, tag string) (*http.Response, error) {
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, r.origin+path, nil)
	if e != nil {
		return nil, ErrInventory
	}
	req.Header.Set("Authorization", "Bearer "+r.token)
	req.Header.Set("Accept", accept)
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-store")
	if tag != "" {
		req.Header.Set("If-Match", tag)
	}
	resp, e := r.client.Do(req)
	if e != nil {
		return nil, ErrInventory
	}
	if len(resp.Header.Values("Content-Encoding")) > 1 || (resp.Header.Get("Content-Encoding") != "" && resp.Header.Get("Content-Encoding") != "identity") || resp.Uncompressed {
		resp.Body.Close()
		return nil, ErrInventory
	}
	return resp, nil
}

// Decode object keys without last-key-wins ambiguity, including nested fields.
func uniqueJSON(d *json.Decoder, depth int) (any, error) {
	if depth > 32 {
		return nil, ErrInventory
	}
	t, e := d.Token()
	if e != nil {
		return nil, ErrInventory
	}
	switch t {
	case json.Delim('{'):
		obj := map[string]any{}
		for d.More() {
			k, e := d.Token()
			key, ok := k.(string)
			if e != nil || !ok {
				return nil, ErrInventory
			}
			if _, ok := obj[key]; ok {
				return nil, ErrInventory
			}
			value, e := uniqueJSON(d, depth+1)
			if e != nil {
				return nil, e
			}
			obj[key] = value
		}
		end, e := d.Token()
		if e != nil || end != json.Delim('}') {
			return nil, ErrInventory
		}
		return obj, nil
	case json.Delim('['):
		list := []any{}
		for d.More() {
			value, e := uniqueJSON(d, depth+1)
			if e != nil {
				return nil, e
			}
			list = append(list, value)
		}
		end, e := d.Token()
		if e != nil || end != json.Delim(']') {
			return nil, ErrInventory
		}
		return list, nil
	case json.Delim('}'), json.Delim(']'):
		return nil, ErrInventory
	default:
		return t, nil
	}
}
func (r *remoteReader) object(ctx context.Context, path string) (map[string]any, error) {
	resp, e := r.get(ctx, path, "application/json", "")
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	if len(resp.Header.Values("Content-Type")) != 1 {
		return nil, ErrInventory
	}
	media, _, e := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if e != nil || media != "application/json" || resp.ContentLength > 4<<20 {
		return nil, ErrInventory
	}
	raw, e := io.ReadAll(io.LimitReader(resp.Body, (4<<20)+1))
	if e != nil || len(raw) > 4<<20 || !utf8.Valid(raw) {
		return nil, ErrInventory
	}
	r.metadataBytes += len(raw)
	if r.metadataBytes > 32<<20 {
		return nil, ErrInventory
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	value, e := uniqueJSON(d, 0)
	if e != nil {
		return nil, e
	}
	if _, e = d.Token(); e != io.EOF {
		return nil, ErrInventory
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return nil, ErrInventory
	}
	return obj, nil
}
func (r *remoteReader) parse(obj map[string]any) (RemoteResource, error) {
	id, ok := obj["id"].(string)
	if !ok || !goodID(r.space, id) {
		return RemoteResource{}, ErrInventory
	}
	name, ok := obj["name"].(string)
	if !ok || name == "" || len(name) > 1024 {
		return RemoteResource{}, ErrInventory
	}
	tag, ok := obj["eTag"].(string)
	if !ok || !tagPattern.MatchString(tag) {
		return RemoteResource{}, ErrInventory
	}
	_, folder := obj["folder"].(map[string]any)
	_, file := obj["file"].(map[string]any)
	if folder == file || (!folder && obj["folder"] != nil) || (!file && obj["file"] != nil) || obj["remoteItem"] != nil || obj["package"] != nil || obj["deleted"] != nil {
		return RemoteResource{}, ErrInventory
	}
	num, ok := obj["size"].(json.Number)
	if !ok {
		return RemoteResource{}, ErrInventory
	}
	size, e := num.Int64()
	if e != nil || size < 0 || size > MaxFileBytes {
		return RemoteResource{}, ErrInventory
	}
	return RemoteResource{Path: name, ID: id, ETag: tag, Folder: folder, Size: size}, nil
}
func (r *remoteReader) item(ctx context.Context, path string) (RemoteResource, error) {
	obj, e := r.object(ctx, path)
	if e != nil {
		return RemoteResource{}, e
	}
	return r.parse(obj)
}
func (r *remoteReader) children(ctx context.Context, path string) ([]RemoteResource, error) {
	records := []RemoteResource{}
	query := "gc-page-size=200"
	prev, digest := "", ""
	for i := 0; i < 32; i++ {
		obj, e := r.object(ctx, path+"?"+query)
		if e != nil {
			return nil, e
		}
		for k := range obj {
			if k != "value" && k != "@odata.nextLink" {
				return nil, ErrInventory
			}
		}
		page, ok := obj["value"].([]any)
		if !ok || len(page) > 200 || (i > 0 && len(page) == 0) || len(records)+len(page) > 5000 {
			return nil, ErrInventory
		}
		for _, entry := range page {
			value, ok := entry.(map[string]any)
			if !ok {
				return nil, ErrInventory
			}
			rec, e := r.parse(value)
			if e != nil || rec.ID <= prev || strings.Contains(rec.Path, "/") || !portable(rec.Path) {
				return nil, ErrInventory
			}
			prev = rec.ID
			records = append(records, rec)
		}
		next, exists := obj["@odata.nextLink"]
		if !exists {
			return records, nil
		}
		link, ok := next.(string)
		if !ok || !strings.HasPrefix(link, "?") || len(link) > 120 || len(page) == 0 {
			return nil, ErrInventory
		}
		match := continuationPattern.FindStringSubmatch(link[1:])
		if len(match) != 3 {
			return nil, ErrInventory
		}
		offset, e := strconv.Atoi(match[1])
		if e != nil || offset != len(records) || offset >= 5000 || (digest != "" && digest != match[2]) {
			return nil, ErrInventory
		}
		digest = match[2]
		query = link[1:]
	}
	return nil, ErrInventory
}
func (r *remoteReader) hash(ctx context.Context, record RemoteResource) (string, error) {
	resp, e := r.get(ctx, "/dav/spaces/"+url.PathEscape(record.ID), "application/octet-stream", record.ETag)
	if e != nil {
		return "", e
	}
	defer resp.Body.Close()
	if len(resp.Header.Values("OC-FileId")) != 1 || resp.Header.Get("OC-FileId") != record.ID || len(resp.Header.Values("ETag")) != 1 || resp.Header.Get("ETag") != record.ETag || len(resp.Header.Values("Content-Range")) != 0 || resp.ContentLength != record.Size {
		return "", ErrInventory
	}
	limit := record.Size
	if limit == 0 {
		limit = 1
	}
	result, e := driveintegrity.Digest(ctx, resp.Body, limit)
	if e != nil || result.Bytes != record.Size {
		return "", ErrInventory
	}
	return result.SHA256, nil
}
