/*
 * Copyright 2026 Kopano and its licensors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *	http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package oidc

import (
	"encoding/json"
	"fmt"

	"github.com/go-jose/go-jose/v4"
)

// JSONWebKeySet is a JWK Set which ignores the keys it cannot use when it is
// unmarshalled from JSON, as RFC 7517 section 5 asks for. This keeps a set
// usable when its publisher adds a key of a type this library does not know,
// for example a post-quantum key.
type JSONWebKeySet struct {
	jose.JSONWebKeySet

	// Skipped holds one error for each member of the set which was ignored.
	Skipped []error `json:"-"`
}

// UnmarshalJSON implements the json.Unmarshaler interface. Only a document
// which is not a JWK Set at all is an error. Members which cannot be decoded
// are left out of Keys and recorded in Skipped.
func (s *JSONWebKeySet) UnmarshalJSON(data []byte) error {
	var raw struct {
		Keys []json.RawMessage `json:"keys"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}

	keys := make([]jose.JSONWebKey, 0, len(raw.Keys))
	var skipped []error
	for i, member := range raw.Keys {
		var key jose.JSONWebKey
		if err := key.UnmarshalJSON(member); err != nil {
			skipped = append(skipped, newSkippedKeyError(i, member, err))
			continue
		}
		keys = append(keys, key)
	}

	s.Keys = keys
	s.Skipped = skipped
	return nil
}

func newSkippedKeyError(index int, member json.RawMessage, err error) error {
	var header struct {
		KeyType string `json:"kty"`
		KeyID   string `json:"kid"`
	}
	_ = json.Unmarshal(member, &header)

	return fmt.Errorf("skipped key %d (kty %q, kid %q): %w", index, header.KeyType, header.KeyID, err)
}
