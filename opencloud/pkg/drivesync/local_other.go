// SPDX-License-Identifier: Apache-2.0
//go:build !linux

package drivesync

import "context"

func LocalRootIdentity(string) (string, error) { return "", ErrInventory }
func LocalInventory(context.Context, string, string, int64) (Inventory, error) {
	return Inventory{}, ErrInventory
}
