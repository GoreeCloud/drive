// SPDX-License-Identifier: Apache-2.0

package download

import (
	"net/http"
	"strings"
)

// scanEntityTag parses the RFC 9110 entity-tag grammar without splitting
// on commas inside quoted opaque tags. Backslash is literal, not an escape.
func scanEntityTag(value string) (tag, remainder string, ok bool) {
	value = strings.TrimLeft(value, " \t")
	start := 0
	if strings.HasPrefix(value, "W/") {
		start = 2
	}
	if len(value) <= start || value[start] != '"' {
		return "", value, false
	}
	for i := start + 1; i < len(value); i++ {
		b := value[i]
		if b == '"' {
			return value[:i+1], value[i+1:], true
		}
		if b != 0x21 && !(b >= 0x23 && b <= 0x7e) && b < 0x80 {
			return "", value, false
		}
	}
	return "", value, false
}

func strongEntityTag(value string) bool {
	tag, rest, ok := scanEntityTag(value)
	return ok && tag == value && rest == "" && !strings.HasPrefix(tag, "W/")
}

// ifMatch allows an existing representation only when the entire condition
// is valid and a strong validator matches (or the condition is exactly *).
func ifMatch(h http.Header, current string) bool {
	return MatchesIfMatch(h, current)
}

// MatchesIfMatch evaluates If-Match against an existing representation. It
// only evaluates the supplied validator; callers must provide mutation-time
// synchronization if using it for a write.
func MatchesIfMatch(h http.Header, current string) bool {
	values := h.Values("If-Match")
	if len(values) == 0 {
		return true
	}
	value := strings.Trim(strings.Join(values, ","), " \t")
	if value == "*" {
		return true
	}
	matched := false
	strong := strongEntityTag(current)
	for {
		tag, rest, ok := scanEntityTag(value)
		if !ok {
			return false
		}
		matched = matched || (strong && tag == current)
		rest = strings.TrimLeft(rest, " \t")
		if rest == "" {
			return matched
		}
		if rest[0] != ',' {
			return false
		}
		value = rest[1:]
	}
}

// ifRange permits a partial response only for a matching strong entity-tag.
// Date-form validators conservatively fall back to a complete response;
// the imported drivers do not establish a strong Last-Modified validator.
func ifRange(h http.Header, current string) bool {
	values := h.Values("If-Range")
	if len(values) == 0 {
		return true
	}
	return len(values) == 1 && strongEntityTag(current) &&
		strings.Trim(values[0], " \t") == current
}
