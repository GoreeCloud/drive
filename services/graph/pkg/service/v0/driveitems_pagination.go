// SPDX-License-Identifier: Apache-2.0
package svc

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

const (
	pageSizeKey             = "gc-page-size"
	pageTokenKey            = "gc-page-token"
	maxFolderPageSize       = 200
	maxFolderPageBytes      = 2 * 1024 * 1024
	maxFolderInventoryBytes = 32 * 1024 * 1024
	maxFolderInventoryItems = 5000
)

var (
	errPageRequest   = errors.New("invalid folder pagination request")
	errPageChanged   = errors.New("folder listing changed; restart enumeration")
	errPageInventory = errors.New("folder inventory exceeds pagination limits or has invalid identities")
)

type folderPageRequest struct {
	size   int
	offset int
	digest string
}

type folderPage struct {
	Value    []json.RawMessage `json:"value"`
	NextLink string            `json:"@odata.nextLink,omitempty"`
}

// Pagination is opt-in. Existing requests (including existing OData
// selection and expansion) retain their original behavior.
func parseFolderPage(raw string) (*folderPageRequest, error) {
	query, err := url.ParseQuery(raw)
	if !query.Has(pageSizeKey) && !query.Has(pageTokenKey) {
		// ParseQuery can discard a malformed explicit parameter entirely.
		for _, field := range strings.Split(raw, "&") {
			key, _, _ := strings.Cut(field, "=")
			decoded, keyErr := url.QueryUnescape(key)
			if keyErr == nil && (decoded == pageSizeKey || decoded == pageTokenKey) {
				return nil, errPageRequest
			}
		}
		return nil, nil
	}
	if err != nil || len(query[pageSizeKey]) != 1 || len(query) > 2 {
		return nil, errPageRequest
	}
	for key, values := range query {
		if (key != pageSizeKey && key != pageTokenKey) || len(values) != 1 {
			return nil, errPageRequest
		}
	}
	size, err := strconv.Atoi(query.Get(pageSizeKey))
	if err != nil || size < 1 || size > maxFolderPageSize || strconv.Itoa(size) != query.Get(pageSizeKey) {
		return nil, errPageRequest
	}
	p := &folderPageRequest{size: size}
	if query.Has(pageTokenKey) {
		offset, digest, ok := strings.Cut(query.Get(pageTokenKey), ".")
		n, err := strconv.Atoi(offset)
		decoded, hexErr := hex.DecodeString(digest)
		if !ok || err != nil || n < 1 || n >= maxFolderInventoryItems || strconv.Itoa(n) != offset ||
			hexErr != nil || len(decoded) != sha256.Size || hex.EncodeToString(decoded) != digest {
			return nil, errPageRequest
		}
		p.offset, p.digest = n, digest
	}
	return p, nil
}

// Every call uses a freshly authorized inventory. The public SHA-256 digest
// is only a consistency check, never a capability or authorization token.
// Sort a private copy to tolerate provider enumeration order changes. Hash the
// exact encoded metadata as well as IDs, page size and collection identity.
func buildFolderPage[T any](items []T, identity func(T) string, scope string, request folderPageRequest) (folderPage, error) {
	result := folderPage{Value: make([]json.RawMessage, 0)}
	if request.size < 1 || request.size > maxFolderPageSize || request.offset < 0 ||
		len(items) > maxFolderInventoryItems {
		return folderPage{}, errPageInventory
	}
	if request.offset > 0 && request.offset >= len(items) {
		return folderPage{}, errPageChanged
	}
	sorted := append([]T(nil), items...)
	sort.Slice(sorted, func(i, j int) bool { return identity(sorted[i]) < identity(sorted[j]) })
	hash := sha256.New()
	header, err := json.Marshal([]any{scope, request.size})
	if err != nil {
		return folderPage{}, errPageInventory
	}
	hash.Write(header)
	hash.Write([]byte{'\n'})
	previous := ""
	totalBytes, pageBytes := 0, 0
	next := request.offset
	for i, item := range sorted {
		id := identity(item)
		if id == "" || id == previous || len(id) > 512 {
			return folderPage{}, errPageInventory
		}
		previous = id
		encoded, err := json.Marshal(item)
		if err != nil || len(encoded)+1 > maxFolderPageBytes ||
			len(encoded)+1 > maxFolderInventoryBytes-totalBytes {
			return folderPage{}, errPageInventory
		}
		totalBytes += len(encoded) + 1
		hash.Write(encoded)
		hash.Write([]byte{'\n'})
		if i == next && len(result.Value) < request.size && len(encoded)+1 <= maxFolderPageBytes-pageBytes {
			result.Value = append(result.Value, encoded)
			pageBytes += len(encoded) + 1
			next++
		}
	}
	digest := hex.EncodeToString(hash.Sum(nil))
	if request.offset > 0 && request.digest != digest {
		return folderPage{}, errPageChanged
	}
	if next < len(sorted) {
		q := url.Values{pageSizeKey: {strconv.Itoa(request.size)}, pageTokenKey: {fmt.Sprintf("%d.%s", next, digest)}}
		// Query-relative to the already authorized collection. Never use a
		// request Host header or emit an arbitrary origin or path.
		result.NextLink = "?" + q.Encode()
	}
	return result, nil
}
