// SPDX-License-Identifier: Apache-2.0

// Package driverouting produces offline, review-only proxy policy candidates.
package driverouting

import (
	"fmt"

	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config"
	"github.com/opencloud-eu/opencloud/services/proxy/pkg/config/defaults"
	"gopkg.in/yaml.v2"
)

// Candidate returns a proxy.yaml fragment derived only from the bundled
// defaults. It never reads installed configuration or starts a service.
// Retained routes keep their original order and all their fields.
func Candidate(profile string) ([]byte, error) {
	var web, office bool
	switch profile {
	case "no-office":
		office = true
	case "no-web":
		web = true
	case "no-legacy-ui":
		web, office = true, true
	default:
		return nil, fmt.Errorf("select an explicit profile: no-office, no-web or no-legacy-ui")
	}
	policies := defaults.DefaultPolicies()
	for i := range policies {
		routes := make([]config.Route, 0, len(policies[i].Routes))
		for _, r := range policies[i].Routes {
			if (web && r.Service == "eu.opencloud.web.web") ||
				(office && r.Service == "eu.opencloud.web.collaboration") {
				continue
			}
			routes = append(routes, r)
		}
		policies[i].Routes = routes
	}
	return yaml.Marshal(struct {
		Policies []config.Policy `yaml:"policies"`
	}{policies})
}
