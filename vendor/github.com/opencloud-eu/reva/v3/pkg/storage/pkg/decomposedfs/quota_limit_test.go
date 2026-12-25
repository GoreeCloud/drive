// SPDX-License-Identifier: Apache-2.0

package decomposedfs

import (
	"testing"

	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/node"
)

func TestLimitQuota(t *testing.T) {
	for _, c := range []struct {
		quota   string
		maximum uint64
		want    string
	}{
		{"", 0, ""},
		{"500", 0, "500"},
		{node.QuotaUnlimited, 0, node.QuotaUnlimited},
		{"", 100, "100"},
		{node.QuotaUnlimited, 100, "100"},
		{node.QuotaUncalculated, 100, "100"},
		{node.QuotaUnknown, 100, "100"},
		{"101", 100, "100"},
		{"100", 100, "100"},
		{"99", 100, "99"},
		{"nonsense", 100, "100"},
	} {
		if got := limitQuota(c.quota, c.maximum); got != c.want {
			t.Errorf("limitQuota(%q, %d) = %q, want %q", c.quota, c.maximum, got, c.want)
		}
	}
	fs := &Decomposedfs{}
	for used, want := range map[uint64]uint64{0: 100, 40: 60, 100: 0, 140: 0} {
		if _, _, remaining, err := fs.calculateTotalUsedRemaining(limitQuota("", 100), used); err != nil || remaining != want {
			t.Errorf("used %d: %d left, %v", used, remaining, err)
		}
	}
}
