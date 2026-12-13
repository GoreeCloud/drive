// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"encoding/json"
	"errors"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
	"sort"
)

const MaxInventoryBytes int64 = 1 << 30

var ErrInventory = errors.New("inventory incomplete or unsafe; no snapshot produced")

type InventoryEntry struct {
	Path   string
	SHA256 string
	Size   int64
}

func (e InventoryEntry) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{e.Path, e.SHA256, e.Size})
}

type Inventory struct {
	Resources    []RemoteResource `json:"resources,omitempty"`
	Schema       int              `json:"schema"`
	Mode         string           `json:"mode"`
	RootIdentity string           `json:"root_identity"`
	Entries      []InventoryEntry `json:"entries"`
	Directories  int              `json:"directories"`
	Bytes        int64            `json:"bytes"`
}
type inventoryBuilder struct {
	inventory Inventory
	names     map[string]string
	fold      cases.Caser
	pathBytes int
}

func newInventory(mode, root string) *inventoryBuilder {
	return &inventoryBuilder{inventory: Inventory{Schema: 1, Mode: mode, RootIdentity: root, Entries: []InventoryEntry{}}, names: map[string]string{}, fold: cases.Fold()}
}
func (b *inventoryBuilder) admit(p string) error {
	if !portable(p) || len(b.names) >= MaxEntries {
		return ErrInventory
	}
	key := norm.NFC.String(b.fold.String(p))
	if _, ok := b.names[key]; ok {
		return ErrPaths
	}
	b.pathBytes += len(p) + len(key)
	if b.pathBytes > MaxManifestBytes/2 {
		return ErrInventory
	}
	b.names[key] = p
	return nil
}
func (b *inventoryBuilder) finish() (Inventory, error) {
	sort.Slice(b.inventory.Resources, func(i, j int) bool { return b.inventory.Resources[i].Path < b.inventory.Resources[j].Path })
	sort.Slice(b.inventory.Entries, func(i, j int) bool { return b.inventory.Entries[i].Path < b.inventory.Entries[j].Path })
	raw, err := json.Marshal(b.inventory)
	if err != nil || len(raw) > MaxManifestBytes {
		return Inventory{}, ErrInventory
	}
	return b.inventory, nil
}
