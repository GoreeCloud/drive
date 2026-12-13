# GoreeCloud Drive Integrity — offline stream verification

The first independently developed Drive integrity utility calculates and verifies SHA-256 over an explicitly provided standard-input stream. It requires no server configuration, login, storage root, private service endpoint or network access. It never modifies the input. This is an operator utility, not an authenticated remote API, backup system, storage scan, or proof of provenance.

Examples from a development binary, using a disposable file or known stream:

    printf abc | goreecloud-drive integrity digest --max-bytes 3
    printf abc | goreecloud-drive integrity verify --max-bytes 3 --sha256 ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad

Success returns one JSON object with sha256 (lowercase hex) and bytes. A digest mismatch, malformed expected digest, invalid limit, read failure or cancellation returns nonzero and no success JSON. Input is streamed in 64 KiB chunks with a 1 GiB default limit and a maximum configurable limit of 1 TiB; an oversized input is detected after at most one extra byte. The caller must provide an independently trusted expected digest. SHA-256 alone is not a signature, authentication mechanism or protection against an attacker who can replace both data and expected digest. The caller owns the stream; a blocked reader may require external interruption. Do not pipe production data into untrusted processes.

The existing upstream storage consistency commands remain separate. Native-client and server-side integrity workflows, permissions, recovery, persistent manifests and MIPS integration remain pending.
