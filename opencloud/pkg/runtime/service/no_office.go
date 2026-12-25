// SPDX-License-Identifier: Apache-2.0
//go:build drive_no_office

package service

import (
	"context"
	"errors"
	"slices"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
)

// Refuse an effective request for an engine not compiled into this binary.
// Called during NewService, before Start binds a listener or launches services.
func registerOffice(cfg *occfg.Config, _ func(string, func(context.Context, *occfg.Config) error)) error {
	name := cfg.Collaboration.Service.Name
	if cfg.Runtime.Services != nil {
		if slices.Contains(cfg.Runtime.Services, name) {
			return errors.New("collaboration service is unavailable in the drive_no_office build")
		}
	} else if slices.Contains(cfg.Runtime.Additional, name) && !slices.Contains(cfg.Runtime.Disabled, name) {
		return errors.New("collaboration service is unavailable in the drive_no_office build")
	}
	return nil
}
