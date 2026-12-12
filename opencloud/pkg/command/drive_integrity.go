// SPDX-License-Identifier: Apache-2.0
package command

import (
	"encoding/json"

	"github.com/spf13/cobra"

	"github.com/opencloud-eu/opencloud/opencloud/pkg/driveintegrity"
	"github.com/opencloud-eu/opencloud/opencloud/pkg/register"
	"github.com/opencloud-eu/opencloud/pkg/config"
)

// DriveIntegrityCommand exposes the offline integrity stream operations.
// It neither parses service configuration nor accesses the storage backend.
func DriveIntegrityCommand(_ *config.Config) *cobra.Command {
	root := &cobra.Command{
		Use:     "integrity",
		Short:   "GoreeCloud Drive offline SHA-256 integrity utilities",
		GroupID: CommandGroupStorage,
	}
	for _, verify := range []bool{false, true} {
		var limit int64
		var expected string
		sub := &cobra.Command{
			Use:   "digest",
			Short: "Calculate the SHA-256 digest of standard input",
			Args:  cobra.NoArgs,
			RunE: func(cmd *cobra.Command, _ []string) error {
				var result driveintegrity.Result
				var err error
				if verify {
					result, err = driveintegrity.Verify(cmd.Context(), cmd.InOrStdin(), limit, expected)
				} else {
					result, err = driveintegrity.Digest(cmd.Context(), cmd.InOrStdin(), limit)
				}
				if err != nil {
					return err
				}
				return json.NewEncoder(cmd.OutOrStdout()).Encode(struct {
					SHA256 string `json:"sha256"`
					Bytes  int64  `json:"bytes"`
				}{result.SHA256, result.Bytes})
			},
		}
		sub.Flags().Int64Var(&limit, "max-bytes", driveintegrity.DefaultMaxBytes, "Maximum allowed input bytes")
		if verify {
			sub.Use = "verify"
			sub.Short = "Verify standard input against an expected SHA-256 digest"
			sub.Flags().StringVar(&expected, "sha256", "", "Expected SHA-256 (64 hexadecimal characters)")
			_ = sub.MarkFlagRequired("sha256")
		}
		root.AddCommand(sub)
	}
	return root
}

func init() {
	register.AddCommand(DriveIntegrityCommand)
}
