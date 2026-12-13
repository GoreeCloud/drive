// SPDX-License-Identifier: Apache-2.0
// Package drivesync is the headless/desktop shared, read-only reconciliation core.
package drivesync

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

const (
	MaxManifestBytes       = 8 << 20
	MaxEntries             = 10000 // per snapshot
	maxPrefixes            = 50000
	maxPrefixBytes         = 16 << 20
	MaxFileBytes     int64 = 1 << 40
)

var ErrManifest = errors.New("invalid or incomplete sync manifest")
var ErrPaths = errors.New("ambiguous or nonportable sync paths")

type fingerprint struct {
	digest string
	size   int64
}
type snapshot map[string]fingerprint

type Decision struct {
	Path   string `json:"path"`
	Action string `json:"action"`
	Review bool   `json:"review_required"`
}
type Plan struct {
	Schema      int        `json:"schema"`
	Mode        string     `json:"mode"`
	Decisions   []Decision `json:"decisions"`
	ReviewCount int        `json:"review_count"`
}

// portable rejects paths that could alias, escape, or select a reserved name
// on supported clients. The planner does not open or resolve any paths.
func portable(path string) bool {
	if path == "" || len(path) > 4096 || !utf8.ValidString(path) || !norm.NFC.IsNormalString(path) {
		return false
	}
	parts := strings.Split(path, "/")
	if len(parts) > 64 {
		return false
	}
	for _, p := range parts {
		if p == "" || p == "." || p == ".." || len(p) > 255 || strings.TrimSpace(p) != p || strings.HasSuffix(p, ".") {
			return false
		}
		for _, r := range p {
			if unicode.IsControl(r) || unicode.In(r, unicode.Cf) || r == unicode.ReplacementChar || strings.ContainsRune("\\<>:\"|?*%", r) {
				return false
			}
		}
		stem := strings.ToUpper(strings.SplitN(p, ".", 2)[0])
		switch stem {
		case "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
			return false
		}
	}
	return true
}

func readSnapshot(ctx context.Context, d *json.Decoder) (snapshot, error) {
	tok, err := d.Token()
	if err != nil || tok != json.Delim('[') {
		return nil, ErrManifest
	}
	result := make(snapshot)
	for d.More() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if len(result) >= MaxEntries {
			return nil, ErrManifest
		}
		tok, err = d.Token()
		if err != nil || tok != json.Delim('[') {
			return nil, ErrManifest
		}
		var path, digest string
		var size int64
		// Tuple schema avoids duplicate JSON field ambiguity in entries.
		if err = d.Decode(&path); err != nil {
			return nil, ErrManifest
		}
		if err = d.Decode(&digest); err != nil {
			return nil, ErrManifest
		}
		// Decode through a number token; null must not be interpreted as zero.
		n, err := d.Token()
		if err != nil {
			return nil, ErrManifest
		}
		num, ok := n.(json.Number)
		if !ok {
			return nil, ErrManifest
		}
		size, err = num.Int64()
		if err != nil || size < 0 || size > MaxFileBytes || num.String() == "-0" {
			return nil, ErrManifest
		}
		tok, err = d.Token()
		if err != nil || tok != json.Delim(']') {
			return nil, ErrManifest
		}
		if !portable(path) {
			return nil, ErrPaths
		}
		if len(digest) != 64 || strings.ToLower(digest) != digest {
			return nil, ErrManifest
		}
		if _, err = hex.DecodeString(digest); err != nil {
			return nil, ErrManifest
		}
		if _, exists := result[path]; exists {
			return nil, ErrPaths
		}
		result[path] = fingerprint{digest, size}
	}
	tok, err = d.Token()
	if err != nil || tok != json.Delim(']') {
		return nil, ErrManifest
	}
	return result, nil
}

// Reconcile accepts an explicit complete baseline, local and remote snapshot.
// Input is untrusted metadata, not proof of file content or authorization.
// No filesystem or network mutation is available in this package.
func Reconcile(ctx context.Context, input io.Reader) (Plan, error) {
	if err := ctx.Err(); err != nil {
		return Plan{}, err
	}
	// Check cancellation between bounded reads and refuse stalled sources.
	// A caller-owned blocked Read still needs external interruption.
	var buf bytes.Buffer
	scratch := make([]byte, 32*1024)
	limited := &io.LimitedReader{R: input, N: MaxManifestBytes + 1}
	stalls := 0
	for {
		if err := ctx.Err(); err != nil {
			return Plan{}, err
		}
		n, e := limited.Read(scratch)
		if n > 0 {
			stalls = 0
			buf.Write(scratch[:n])
		} else if e == nil {
			stalls++
			if stalls >= 100 {
				return Plan{}, ErrManifest
			}
		}
		if buf.Len() > MaxManifestBytes {
			return Plan{}, ErrManifest
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			return Plan{}, ErrManifest
		}
	}
	raw := buf.Bytes()
	if len(raw) > MaxManifestBytes || !utf8.Valid(raw) {
		return Plan{}, ErrManifest
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	tok, err := d.Token()
	if err != nil || tok != json.Delim('{') {
		return Plan{}, ErrManifest
	}
	seen := map[string]bool{}
	snapshots := map[string]snapshot{}
	for d.More() {
		if err := ctx.Err(); err != nil {
			return Plan{}, err
		}
		token, err := d.Token()
		if err != nil {
			return Plan{}, ErrManifest
		}
		key, ok := token.(string)
		if !ok || seen[key] {
			return Plan{}, ErrManifest
		}
		seen[key] = true
		switch key {
		case "schema":
			v, e := d.Token()
			if e != nil || v != json.Number("1") {
				return Plan{}, ErrManifest
			}
		case "baseline", "local", "remote":
			s, e := readSnapshot(ctx, d)
			if e != nil {
				return Plan{}, e
			}
			snapshots[key] = s
		default:
			return Plan{}, ErrManifest
		}
	}
	tok, err = d.Token()
	if err != nil || tok != json.Delim('}') || len(seen) != 4 {
		return Plan{}, ErrManifest
	}
	if _, err = d.Token(); err != io.EOF {
		return Plan{}, ErrManifest
	}
	// Check each prefix as well as each full path, across all snapshots.
	// Case-only renames and file/directory transitions require manual review.
	folded := map[string]string{}
	files := map[string]bool{}
	dirs := map[string]bool{}
	fold := cases.Fold()
	prefixBytes := 0
	for _, s := range snapshots {
		for p := range s {
			if err := ctx.Err(); err != nil {
				return Plan{}, err
			}
			parts := strings.Split(p, "/")
			for i := 1; i <= len(parts); i++ {
				prefix := strings.Join(parts[:i], "/")
				key := norm.NFC.String(fold.String(prefix))
				if old, ok := folded[key]; ok {
					if old != prefix {
						return Plan{}, ErrPaths
					}
				} else {
					prefixBytes += len(key) + len(prefix)
					if len(folded) >= maxPrefixes || prefixBytes > maxPrefixBytes {
						return Plan{}, ErrManifest
					}
					folded[key] = prefix
				}
				if i == len(parts) {
					files[key] = true
				} else {
					dirs[key] = true
				}
				if files[key] && dirs[key] {
					return Plan{}, ErrPaths
				}
			}
		}
	}
	base, local, remote := snapshots["baseline"], snapshots["local"], snapshots["remote"]
	paths := make([]string, 0, len(files))
	for key := range files {
		paths = append(paths, folded[key])
	}
	sort.Strings(paths)
	out := Plan{Schema: 1, Mode: "dry-run-only", Decisions: make([]Decision, 0, len(paths))}
	for _, p := range paths {
		if err := ctx.Err(); err != nil {
			return Plan{}, err
		}
		b, bok := base[p]
		l, lok := local[p]
		r, rok := remote[p]
		equal := func(x fingerprint, xok bool, y fingerprint, yok bool) bool { return xok == yok && (!xok || x == y) }
		same := equal(l, lok, r, rok)
		localChanged := !equal(b, bok, l, lok)
		remoteChanged := !equal(b, bok, r, rok)
		action := "conflict"
		review := true
		switch {
		case same && !localChanged:
			action = "unchanged"
			review = false
		case same && !lok:
			action = "both-absent-review"
		case same:
			action = "converged"
			review = false
		case localChanged && !remoteChanged:
			switch {
			case !lok:
				action = "local-deletion-review"
			case !bok:
				action = "upload-create"
				review = false
			default:
				action = "upload-update-review"
			}
		case remoteChanged && !localChanged:
			switch {
			case !rok:
				action = "remote-deletion-review"
			case !bok:
				action = "download-create"
				review = false
			default:
				action = "download-update-review"
			}
		}
		if review {
			out.ReviewCount++
		}
		out.Decisions = append(out.Decisions, Decision{Path: p, Action: action, Review: review})
	}
	return out, nil
}
