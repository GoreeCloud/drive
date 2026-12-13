// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
)

var ErrJournal = errors.New("sync journal unavailable, inconsistent, or outside admitted scope")
var ErrBaseline = errors.New("baseline admission requires matching independently scanned file inventories")

const MaxJournalPlans = 8

type SyncProfile struct {
	ID            string `json:"id"`
	LocalRoot     string `json:"local_root"`
	LocalIdentity string `json:"local_identity"`
	Origin        string `json:"origin"`
	Space         string `json:"space"`
	RemoteRoot    string `json:"remote_root"`
	Actor         string `json:"actor"`
	MaxBytes      int64  `json:"max_bytes"`
}

var profileID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func (p SyncProfile) valid() bool {
	return profileID.MatchString(p.ID) && filepath.IsAbs(p.LocalRoot) && filepath.Clean(p.LocalRoot) == p.LocalRoot && p.LocalRoot != "/" && len(p.LocalRoot) <= 4096 && strings.HasPrefix(p.LocalIdentity, "linux:") && len(p.LocalIdentity) <= 128 && goodOrigin(p.Origin) && len(p.Origin) <= 512 && goodSpace(p.Space) && goodID(p.Space, p.RemoteRoot) && goodPart(p.Actor) && p.MaxBytes >= 1 && p.MaxBytes <= MaxInventoryBytes
}
func (p SyncProfile) remoteIdentity() string { return p.Origin + "|" + p.Space + "|" + p.RemoteRoot }

type JournalStatus struct {
	Schema      int    `json:"schema"`
	Mode        string `json:"mode"`
	ProfileID   string `json:"profile_id"`
	Baseline    bool   `json:"baseline_admitted"`
	Generation  int    `json:"generation"`
	Decisions   int    `json:"decisions"`
	ReviewCount int    `json:"review_count"`
}
type JournalPlan struct {
	ProfileID      string `json:"profile_id"`
	Generation     int    `json:"generation"`
	Mode           string `json:"mode"`
	BaselineSHA256 string `json:"baseline_sha256"`
	LocalSHA256    string `json:"local_inventory_sha256"`
	RemoteSHA256   string `json:"remote_inventory_sha256"`
	Plan           Plan   `json:"plan"`
}
type inventoryScan func(context.Context, SyncProfile, string) (Inventory, Inventory, error)

func scanProfile(ctx context.Context, p SyncProfile, token string) (Inventory, Inventory, error) {
	transport := newRemoteTransport()
	defer transport.CloseIdleConnections()
	return scanProfileWithTransport(ctx, p, token, transport)
}
func scanProfileWithTransport(ctx context.Context, p SyncProfile, token string, transport http.RoundTripper) (Inventory, Inventory, error) {
	local, err := LocalInventory(ctx, p.LocalRoot, p.LocalIdentity, p.MaxBytes)
	if err != nil {
		return Inventory{}, Inventory{}, err
	}
	remote, err := remoteInventoryForActor(ctx, p.Origin, p.Space, p.RemoteRoot, token, p.Actor, p.MaxBytes, transport)
	if err != nil {
		return Inventory{}, Inventory{}, err
	}
	// A second local scan detects observed changes during remote enumeration.
	again, err := LocalInventory(ctx, p.LocalRoot, p.LocalIdentity, p.MaxBytes)
	if err != nil || !sameEntries(local.Entries, again.Entries) || local.Directories != again.Directories {
		return Inventory{}, Inventory{}, ErrInventory
	}
	return local, remote, nil
}
func sameEntries(a, b []InventoryEntry) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
