// SPDX-License-Identifier: Apache-2.0

package parser

import (
	"fmt"

	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
)

// ValidateCompiledRoutes checks the effective policies after ParseConfig has
// applied defaults and additional policies. It does not rewrite routes,
// resolve registry services, or establish that a policy is safe to deploy.
func ValidateCompiledRoutes(cfg *config.Config) error {
	if !omitLegacyWeb && !omitOffice {
		return nil
	}
	if cfg == nil || cfg.Policies == nil {
		return fmt.Errorf("reduced Drive proxy requires effective routing policies")
	}
	for _, policy := range cfg.Policies {
		for _, route := range policy.Routes {
			switch {
			case omitLegacyWeb && route.Service == "eu.opencloud.web.web":
				return fmt.Errorf("drive_no_web: effective proxy policies reference the omitted web service; supply reviewed routing policies")
			case omitOffice && route.Service == "eu.opencloud.web.collaboration":
				return fmt.Errorf("drive_no_office: effective proxy policies reference the omitted collaboration service; supply reviewed routing policies")
			}
		}
	}
	return nil
}
