// SPDX-License-Identifier: Apache-2.0

// Command drive-backend-fixture is a synthetic OpenID Connect provider and a
// black-box probe for an isolated rehearsal of the GoreeCloud Drive backend.
// It creates throwaway keys and identities at every start. Never expose it or
// configure it as the provider of a real deployment.
package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	if len(os.Args) < 2 {
		fail(fmt.Errorf("usage: drive-backend-fixture provider|probe [flags]"))
	}
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	dir := fs.String("dir", "/fixture", "directory shared by provider and probe")
	switch os.Args[1] {
	case "provider":
		host := fs.String("host", "id.fixture.test", "provider host name")
		web := fs.String("web", "", "origin served as https://"+driveHost+", in place of the operator's HTTPS proxy")
		_ = fs.Parse(os.Args[2:])
		fail(runProvider(*dir, *host, *web))
	case "probe":
		base := fs.String("base", "http://backend:9200", "backend origin inside the isolated network")
		phase := fs.String("phase", "seed", "seed writes and checks synthetic data, verify checks data seeded earlier, program checks a program account in a whole space")
		_ = fs.Parse(os.Args[2:])
		fail(runProbe(*dir, *base, *phase))
	default:
		fail(fmt.Errorf("unknown command %q", os.Args[1]))
	}
}

func fail(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}
