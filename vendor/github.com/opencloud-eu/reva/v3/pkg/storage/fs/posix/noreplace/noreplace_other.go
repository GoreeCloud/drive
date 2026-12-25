// SPDX-License-Identifier: Apache-2.0

//go:build !linux

package noreplace

func rename(string, string) (err error, supported bool) { return nil, false } //nolint:revive // see the Linux variant
