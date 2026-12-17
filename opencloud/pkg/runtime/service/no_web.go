// SPDX-License-Identifier: Apache-2.0
//go:build drive_no_web

package service

import (
	"context"
	"errors"
	"slices"

	occfg "github.com/opencloud-eu/opencloud/pkg/config"
)

// Web was a default service. Require an explicit selection that excludes it;
// never silently reinterpret the default service set in a reduced binary.
func registerLegacyWeb(cfg *occfg.Config, _ func(int, string, func(context.Context, *occfg.Config) error)) error {
	name := cfg.Web.Service.Name
	if cfg.Runtime.Services != nil {
		if !slices.Contains(cfg.Runtime.Services, name) {
			return nil
		}
	} else if slices.Contains(cfg.Runtime.Disabled, name) {
		return nil
	}
	return errors.New("web service is unavailable in the drive_no_web build; explicitly exclude web from the runtime service selection")
}
