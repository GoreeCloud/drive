// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo

package drivesync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"

	_ "github.com/mattn/go-sqlite3"
	"golang.org/x/sys/unix"
)

const journalName = "sync.sqlite3"
const journalAppID = 0x47434453
const maxJournalSize = 128 << 20
const schemaSQL = `
CREATE TABLE profile (id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL, digest TEXT NOT NULL);
CREATE TABLE baseline (id INTEGER PRIMARY KEY CHECK(id=1), entries BLOB NOT NULL, digest TEXT NOT NULL);
CREATE TABLE plans (generation INTEGER PRIMARY KEY CHECK(generation BETWEEN 1 AND 8), data BLOB NOT NULL, digest TEXT NOT NULL);
PRAGMA application_id=1195590739;
PRAGMA user_version=1;
`

type Journal struct {
	db      *sql.DB
	dir     *os.File
	profile SyncProfile
	scan    inventoryScan
	version int
}

func digestBytes(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func inside(a, b string) bool     { return a == b || strings.HasPrefix(a, b+"/") }
func privateFile(dir int, name string, required bool) error {
	fd, err := unix.Openat(dir, name, unix.O_PATH|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err == unix.ENOENT && !required {
		return nil
	}
	if err != nil {
		return ErrJournal
	}
	defer unix.Close(fd)
	var s unix.Stat_t
	if unix.Fstat(fd, &s) != nil || s.Mode&unix.S_IFMT != unix.S_IFREG || s.Mode&07777 != 0600 || s.Uid != uint32(os.Geteuid()) || s.Nlink != 1 || s.Size > maxJournalSize {
		return ErrJournal
	}
	return nil
}

// Only an existing owner-private directory on a trusted local filesystem is
// accepted. The directory lock spans all DB access and network scans.
func openJournal(ctx context.Context, path string, create *SyncProfile) (j *Journal, err error) {
	dir, st, e := rootOpen(path)
	if e != nil {
		return nil, ErrJournal
	}
	j = &Journal{dir: dir, scan: scanProfile}
	cleanup := j
	defer func() {
		if err != nil {
			cleanup.Close()
		}
	}()
	if st.Uid != uint32(os.Geteuid()) || st.Mode&07777 != 0700 {
		return nil, ErrJournal
	}
	fd := int(dir.Fd())
	if unix.Flock(fd, unix.LOCK_EX|unix.LOCK_NB) != nil {
		return nil, ErrJournal
	}
	// Refuse any unexpected sidecars. A regular private rollback journal
	// may legitimately remain after process failure and SQLite recovers it.
	names, e := dir.Readdirnames(16)
	if e != nil && e != io.EOF {
		return nil, ErrJournal
	}
	if len(names) >= 16 {
		return nil, ErrJournal
	}
	for _, name := range names {
		if name != journalName && name != journalName+"-journal" {
			return nil, ErrJournal
		}
		if privateFile(fd, name, true) != nil {
			return nil, ErrJournal
		}
	}
	if create != nil {
		if len(names) != 0 || !create.valid() || inside(path, create.LocalRoot) || inside(create.LocalRoot, path) {
			return nil, ErrJournal
		}
		id, e := LocalRootIdentity(create.LocalRoot)
		if e != nil || id != create.LocalIdentity {
			return nil, ErrJournal
		}
		file, e := unix.Openat(fd, journalName, unix.O_RDWR|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
		if e != nil {
			return nil, ErrJournal
		}
		e = unix.Close(file)
		if e != nil || unix.Fsync(fd) != nil {
			return nil, ErrJournal
		}
	}
	if privateFile(fd, journalName, true) != nil || privateFile(fd, journalName+"-journal", false) != nil {
		return nil, ErrJournal
	}
	// The trusted directory must not be renamed during use. The pinned
	// procfs path prevents selecting a replacement at the original pathname.
	uri := url.URL{Scheme: "file", Path: fmt.Sprintf("/proc/self/fd/%d/%s", fd, journalName)}
	j.db, e = sql.Open("sqlite3", uri.String()+"?mode=rw&_busy_timeout=1000&_foreign_keys=on&_synchronous=FULL&_txlock=immediate")
	if e != nil {
		return nil, ErrJournal
	}
	j.db.SetMaxOpenConns(1)
	j.db.SetMaxIdleConns(1)
	if j.db.PingContext(ctx) != nil {
		return nil, ErrJournal
	}
	if _, e = j.db.ExecContext(ctx, "PRAGMA trusted_schema=OFF"); e != nil {
		return nil, ErrJournal
	}
	var trusted int
	if j.db.QueryRowContext(ctx, "PRAGMA trusted_schema").Scan(&trusted) != nil || trusted != 0 {
		return nil, ErrJournal
	}
	var mode string
	var pageSize int
	if j.db.QueryRowContext(ctx, "PRAGMA journal_mode").Scan(&mode) != nil || mode != "delete" || j.db.QueryRowContext(ctx, "PRAGMA page_size").Scan(&pageSize) != nil || pageSize != 4096 {
		return nil, ErrJournal
	}
	var limit int
	if j.db.QueryRowContext(ctx, "PRAGMA max_page_count=32768").Scan(&limit) != nil || limit != 32768 {
		return nil, ErrJournal
	}
	if create != nil {
		raw, e := json.Marshal(create)
		if e != nil {
			return nil, ErrJournal
		}
		tx, e := j.db.BeginTx(ctx, nil)
		if e != nil {
			return nil, ErrJournal
		}
		defer tx.Rollback()
		if _, e = tx.ExecContext(ctx, schemaSQL+queueSchemaSQL); e != nil {
			return nil, ErrJournal
		}
		if _, e = tx.ExecContext(ctx, "INSERT INTO profile VALUES (1,?,?)", raw, digestBytes(raw)); e != nil {
			return nil, ErrJournal
		}
		if tx.Commit() != nil || unix.Fsync(fd) != nil {
			return nil, ErrJournal
		}
	}
	var app, version int
	var check string
	if j.db.QueryRowContext(ctx, "PRAGMA application_id").Scan(&app) != nil || app != journalAppID || j.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version) != nil || (version != 1 && version != 2 && version != 3 && version != 4 && version != 5 && version != 6 && version != 7) || j.db.QueryRowContext(ctx, "PRAGMA quick_check(1)").Scan(&check) != nil || check != "ok" {
		return nil, ErrJournal
	}
	j.version = version
	if version >= 6 {
		var secure int
		if j.db.QueryRowContext(ctx, "PRAGMA secure_delete=ON").Scan(&secure) != nil || secure != 1 {
			return nil, ErrJournal
		}
	}
	var raw []byte
	var hash string
	if j.db.QueryRowContext(ctx, "SELECT data,digest FROM profile WHERE id=1 AND length(data)<=8192").Scan(&raw, &hash) != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &j.profile) != nil || !j.profile.valid() || inside(path, j.profile.LocalRoot) || inside(j.profile.LocalRoot, path) {
		return nil, ErrJournal
	}
	canonical, e := json.Marshal(j.profile)
	if e != nil || !bytes.Equal(canonical, raw) {
		return nil, ErrJournal
	}
	other, current, e := rootOpen(path)
	if e != nil {
		return nil, ErrJournal
	}
	other.Close()
	if rootIdentity(st) != rootIdentity(current) {
		return nil, ErrJournal
	}
	if j.version >= 5 {
		if _, e = j.BatchHistory(ctx); e != nil {
			return nil, e
		}
	}
	if j.version >= 6 {
		if _, _, e = j.readDownloadProgress(ctx); e != nil {
			return nil, e
		}
	}
	if j.version == 7 {
		if _, e = j.UploadProgress(ctx); e != nil {
			return nil, e
		}
	}
	if e = j.recoverQueue(ctx); e != nil {
		return nil, e
	}
	if _, e = j.Status(ctx); e != nil {
		return nil, e
	}
	if privateFile(fd, journalName, true) != nil || privateFile(fd, journalName+"-journal", false) != nil {
		return nil, ErrJournal
	}
	return j, nil
}
func InitJournal(ctx context.Context, path string, p SyncProfile) (JournalStatus, error) {
	j, e := openJournal(ctx, path, &p)
	if e != nil {
		return JournalStatus{}, e
	}
	defer j.Close()
	return j.Status(ctx)
}
func OpenJournal(ctx context.Context, path string) (*Journal, error) {
	return openJournal(ctx, path, nil)
}
func (j *Journal) Close() {
	if j.db != nil {
		j.db.Close()
	}
	if j.dir != nil {
		j.dir.Close()
	}
}
func (j *Journal) baseline(ctx context.Context) (json.RawMessage, string, error) {
	var raw []byte
	var hash string
	e := j.db.QueryRowContext(ctx, "SELECT entries,digest FROM baseline WHERE id=1 AND length(entries)<=?", MaxManifestBytes).Scan(&raw, &hash)
	if e == sql.ErrNoRows {
		var n int
		if j.db.QueryRowContext(ctx, "SELECT count(*) FROM baseline").Scan(&n) != nil || n != 0 {
			return nil, "", ErrJournal
		}
		return nil, "", nil
	}
	if e != nil || digestBytes(raw) != hash {
		return nil, "", ErrJournal
	}
	empty := Inventory{Entries: []InventoryEntry{}}
	if _, e := compare(ctx, json.RawMessage(raw), empty, empty); e != nil {
		return nil, "", ErrJournal
	}
	return raw, hash, nil
}
func validDigest(v string) bool {
	decoded, e := hex.DecodeString(v)
	return e == nil && len(decoded) == sha256.Size && hex.EncodeToString(decoded) == v
}
func validRecordedPlan(p Plan) bool {
	if p.Schema != 1 || p.Mode != "dry-run-only" || p.Decisions == nil || len(p.Decisions) > 3*MaxEntries {
		return false
	}
	previous := ""
	reviews := 0
	for _, d := range p.Decisions {
		if !portable(d.Path) || d.Path <= previous {
			return false
		}
		previous = d.Path
		switch d.Action {
		case "unchanged", "converged", "upload-create", "download-create":
			if d.Review {
				return false
			}
		case "conflict", "local-deletion-review", "remote-deletion-review", "both-absent-review", "upload-update-review", "download-update-review":
			if !d.Review {
				return false
			}
			reviews++
		default:
			return false
		}
	}
	return reviews == p.ReviewCount
}
func (j *Journal) latest(ctx context.Context) (JournalPlan, error) {
	var n, max int
	if j.db.QueryRowContext(ctx, "SELECT count(*),coalesce(max(generation),0) FROM plans").Scan(&n, &max) != nil || n != max || n > MaxJournalPlans {
		return JournalPlan{}, ErrJournal
	}
	if n == 0 {
		return JournalPlan{}, nil
	}
	_, base, e := j.baseline(ctx)
	if e != nil || base == "" {
		return JournalPlan{}, ErrJournal
	}
	var latest JournalPlan
	for generation := 1; generation <= max; generation++ {
		var raw []byte
		var hash string
		var result JournalPlan
		if j.db.QueryRowContext(ctx, "SELECT data,digest FROM plans WHERE generation=? AND length(data)<=?", generation, MaxManifestBytes).Scan(&raw, &hash) != nil || digestBytes(raw) != hash || json.Unmarshal(raw, &result) != nil || result.Generation != generation || result.ProfileID != j.profile.ID || result.Mode != "advisory-only" || result.BaselineSHA256 != base || !validDigest(result.LocalSHA256) || !validDigest(result.RemoteSHA256) || !validRecordedPlan(result.Plan) {
			return JournalPlan{}, ErrJournal
		}
		canonical, e := json.Marshal(result)
		if e != nil || !bytes.Equal(canonical, raw) {
			return JournalPlan{}, ErrJournal
		}
		latest = result
	}
	return latest, nil
}
func (j *Journal) Status(ctx context.Context) (JournalStatus, error) {
	base, _, e := j.baseline(ctx)
	if e != nil {
		return JournalStatus{}, e
	}
	last, e := j.latest(ctx)
	if e != nil {
		return JournalStatus{}, e
	}
	return JournalStatus{Schema: 1, Mode: "advisory-only", ProfileID: j.profile.ID, Baseline: base != nil, Generation: last.Generation, Decisions: len(last.Plan.Decisions), ReviewCount: last.Plan.ReviewCount}, nil
}
func (j *Journal) ReadPlan(ctx context.Context) (JournalPlan, error) {
	last, e := j.latest(ctx)
	if e != nil || last.Generation == 0 {
		return JournalPlan{}, ErrJournal
	}
	return last, nil
}
func (j *Journal) observations(ctx context.Context, token string) (Inventory, Inventory, error) {
	if !goodToken(token) {
		return Inventory{}, Inventory{}, ErrJournal
	}
	a, b, e := j.scan(ctx, j.profile, token)
	if e != nil {
		return Inventory{}, Inventory{}, e
	}
	if a.Schema != 1 || b.Schema != 1 || a.Mode != "local-read-only" || b.Mode != "remote-read-only" || a.RootIdentity != j.profile.LocalIdentity || b.RootIdentity != j.profile.remoteIdentity() || a.Entries == nil || b.Entries == nil || a.Bytes < 0 || b.Bytes < 0 || a.Bytes > j.profile.MaxBytes || b.Bytes > j.profile.MaxBytes {
		return Inventory{}, Inventory{}, ErrJournal
	}
	return a, b, nil
}
func compare(ctx context.Context, base json.RawMessage, a, b Inventory) (Plan, error) {
	l, e := json.Marshal(a.Entries)
	if e != nil {
		return Plan{}, ErrJournal
	}
	r, e := json.Marshal(b.Entries)
	if e != nil {
		return Plan{}, ErrJournal
	}
	manifest, e := json.Marshal(map[string]any{"schema": 1, "baseline": base, "local": json.RawMessage(l), "remote": json.RawMessage(r)})
	if e != nil {
		return Plan{}, ErrJournal
	}
	return Reconcile(ctx, bytes.NewReader(manifest))
}
func (j *Journal) AdmitBaseline(ctx context.Context, token string) (JournalStatus, error) {
	base, _, e := j.baseline(ctx)
	if e != nil || base != nil {
		return JournalStatus{}, ErrJournal
	}
	a, b, e := j.observations(ctx, token)
	if e != nil {
		return JournalStatus{}, e
	}
	if !sameEntries(a.Entries, b.Entries) {
		return JournalStatus{}, ErrBaseline
	}
	// Check the same manifest schema/path ambiguity rules before persistence.
	if _, e = compare(ctx, json.RawMessage("[]"), a, b); e != nil {
		return JournalStatus{}, e
	}
	raw, e := json.Marshal(a.Entries)
	if e != nil {
		return JournalStatus{}, ErrJournal
	}
	tx, e := j.db.BeginTx(ctx, nil)
	if e != nil {
		return JournalStatus{}, ErrJournal
	}
	defer tx.Rollback()
	if _, e = tx.ExecContext(ctx, "INSERT INTO baseline VALUES(1,?,?)", raw, digestBytes(raw)); e != nil || tx.Commit() != nil {
		return JournalStatus{}, ErrJournal
	}
	return j.Status(ctx)
}
func (j *Journal) RecordPlan(ctx context.Context, token string) (JournalPlan, error) {
	if j.version >= 2 {
		q, e := j.queue(ctx)
		if e != nil || q.Generation != 0 {
			return JournalPlan{}, ErrQueue
		}
	}
	base, hash, e := j.baseline(ctx)
	if e != nil || base == nil {
		return JournalPlan{}, ErrJournal
	}
	prior, e := j.latest(ctx)
	if e != nil || prior.Generation >= MaxJournalPlans {
		return JournalPlan{}, ErrJournal
	}
	a, b, e := j.observations(ctx, token)
	if e != nil {
		return JournalPlan{}, e
	}
	plan, e := compare(ctx, base, a, b)
	if e != nil {
		return JournalPlan{}, e
	}
	left, e := json.Marshal(a)
	if e != nil || len(left) > MaxManifestBytes {
		return JournalPlan{}, ErrJournal
	}
	right, e := json.Marshal(b)
	if e != nil || len(right) > MaxManifestBytes {
		return JournalPlan{}, ErrJournal
	}
	result := JournalPlan{ProfileID: j.profile.ID, Generation: prior.Generation + 1, Mode: "advisory-only", BaselineSHA256: hash, LocalSHA256: digestBytes(left), RemoteSHA256: digestBytes(right), Plan: plan}
	raw, e := json.Marshal(result)
	if e != nil || len(raw) > MaxManifestBytes {
		return JournalPlan{}, ErrJournal
	}
	tx, e := j.db.BeginTx(ctx, nil)
	if e != nil {
		return JournalPlan{}, ErrJournal
	}
	defer tx.Rollback()
	if _, e = tx.ExecContext(ctx, "INSERT INTO plans VALUES(?,?,?)", result.Generation, raw, digestBytes(raw)); e != nil || tx.Commit() != nil {
		return JournalPlan{}, ErrJournal
	}
	return j.ReadPlan(ctx)
}
