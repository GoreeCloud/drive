// SPDX-License-Identifier: Apache-2.0
//go:build drive_no_web

package command

import "github.com/opencloud-eu/opencloud/opencloud/pkg/register"

func legacyWebServiceCommands() []register.Command { return nil }
