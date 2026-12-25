// SPDX-License-Identifier: Apache-2.0
package svc

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

type pageFixture struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func pageID(item pageFixture) string { return item.ID }
func parseNext(t *testing.T, next string) folderPageRequest {
	t.Helper()
	if !strings.HasPrefix(next, "?") {
		t.Fatalf("unsafe or missing continuation: %q", next)
	}
	p, err := parseFolderPage(strings.TrimPrefix(next, "?"))
	if err != nil || p == nil {
		t.Fatalf("invalid continuation: %v", err)
	}
	return *p
}
func decodeIDs(t *testing.T, p folderPage) string {
	t.Helper()
	var ids []string
	for _, raw := range p.Value {
		var item pageFixture
		if err := json.Unmarshal(raw, &item); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, item.ID)
	}
	return strings.Join(ids, ",")
}

func TestFolderPageRequest(t *testing.T) {
	for _, raw := range []string{"", "%24select=name", "%24top=4", "other=ignored"} {
		p, e := parseFolderPage(raw)
		if e != nil || p != nil {
			t.Fatalf("legacy request altered: %q %v", raw, e)
		}
	}
	for _, raw := range []string{"gc-page-size=1", "gc-page-size=200"} {
		p, e := parseFolderPage(raw)
		if e != nil || p == nil {
			t.Fatalf("valid request rejected: %q %v", raw, e)
		}
	}
	for _, raw := range []string{"gc-page-size=%GG", "gc-page-size=2;bad=3", "gc%2Dpage-size=%GG", "gc-page-size=0", "gc-page-size=201", "gc-page-size=01", "gc-page-size=%2B2",
		"gc-page-size=2&gc-page-size=3", "gc-page-token=bogus", "gc-page-size=2&gc-page-token=",
		"gc-page-size=2&%24select=name", "gc-page-size=2&gc-page-token=0." + strings.Repeat("a", 64),
		"gc-page-size=2&gc-page-token=5000." + strings.Repeat("a", 64),
		"gc-page-size=2&gc-page-token=1." + strings.Repeat("A", 64),
		"gc-page-size=2&other=%GG"} {
		if _, e := parseFolderPage(raw); !errors.Is(e, errPageRequest) {
			t.Fatalf("accepted malformed request %q: %v", raw, e)
		}
	}
}
func TestFolderPaginationOrderedCompleteAndEmpty(t *testing.T) {
	items := []pageFixture{{"c", "C"}, {"a", "A"}, {"b", "B"}}
	first, e := buildFolderPage(items, pageID, "scope", folderPageRequest{size: 2})
	if e != nil || decodeIDs(t, first) != "a,b" || items[0].ID != "c" {
		t.Fatalf("first: %v", e)
	}
	next := parseNext(t, first.NextLink)
	last, e := buildFolderPage([]pageFixture{items[1], items[0], items[2]}, pageID, "scope", next)
	if e != nil || decodeIDs(t, last) != "c" || last.NextLink != "" {
		t.Fatalf("last: %v", e)
	}
	empty, e := buildFolderPage([]pageFixture{}, pageID, "scope", folderPageRequest{size: 2})
	if e != nil || empty.Value == nil || len(empty.Value) != 0 || empty.NextLink != "" {
		t.Fatalf("empty: %v", e)
	}
}
func TestFolderPaginationChangesAndScopeFailClosed(t *testing.T) {
	items := []pageFixture{{"a", "A"}, {"b", "B"}, {"c", "C"}}
	first, e := buildFolderPage(items, pageID, "scope", folderPageRequest{size: 1})
	if e != nil {
		t.Fatal(e)
	}
	next := parseNext(t, first.NextLink)
	for _, tc := range []struct {
		items []pageFixture
		scope string
		req   folderPageRequest
	}{
		{[]pageFixture{{"a", "changed"}, items[1], items[2]}, "scope", next},
		{items[1:], "scope", next}, {items, "another", next},
		{items, "scope", folderPageRequest{size: 2, offset: next.offset, digest: next.digest}},
		{items, "scope", folderPageRequest{size: 1, offset: 3, digest: next.digest}},
		{items, "scope", folderPageRequest{size: 1, offset: 1, digest: strings.Repeat("0", 64)}},
	} {
		result, e := buildFolderPage(tc.items, pageID, tc.scope, tc.req)
		if !errors.Is(e, errPageChanged) || result.Value != nil || result.NextLink != "" {
			t.Fatalf("stale request yielded data: %v", e)
		}
	}
}
func TestFolderPaginationInventoryBounds(t *testing.T) {
	for _, items := range [][]pageFixture{{{"", "A"}}, {{"a", "A"}, {"a", "B"}}, {{"a", strings.Repeat("a", maxFolderPageBytes)}}, make([]pageFixture, maxFolderInventoryItems+1)} {
		if p, e := buildFolderPage(items, pageID, "scope", folderPageRequest{size: 2}); !errors.Is(e, errPageInventory) || p.Value != nil {
			t.Fatalf("invalid inventory: %v", e)
		}
	}
	big := strings.Repeat("z", maxFolderPageBytes/2)
	items := []pageFixture{{"a", big}, {"b", big}, {"c", "C"}}
	first, e := buildFolderPage(items, pageID, "scope", folderPageRequest{size: 3})
	if e != nil || decodeIDs(t, first) != "a" {
		t.Fatalf("byte cap: %v", e)
	}
	second, e := buildFolderPage(items, pageID, "scope", parseNext(t, first.NextLink))
	if e != nil || decodeIDs(t, second) != "b,c" || second.NextLink != "" {
		t.Fatalf("byte continuation: %v", e)
	}
}
