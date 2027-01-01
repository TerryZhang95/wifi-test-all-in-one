package control

import (
	"io/fs"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type historyQuery struct {
	before   string
	from, to *time.Time
	address  string
	protocol string
	phase    string
	note     string
}

// time.Parse also accepts one-digit hours, decimal commas and an offset
// of 24:00. Reject these so an invalid bound cannot silently shift a day.
var historyInstant = regexp.MustCompile(`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$`)

// A bad filter must fail closed. The same endpoint supplies both the visible
// page and the IDs for a "select all matching" operation.
func parseHistoryQuery(raw string) (historyQuery, error) {
	var q historyQuery
	values, err := url.ParseQuery(raw)
	if err != nil {
		return q, fs.ErrInvalid
	}
	for key, entries := range values {
		if len(entries) != 1 || entries[0] == "" {
			return q, fs.ErrInvalid
		}
		value := entries[0]
		switch key {
		case "before":
			q.before = value
		case "from", "to":
			at, err := time.Parse(time.RFC3339, value)
			if err != nil || !historyInstant.MatchString(value) {
				return q, fs.ErrInvalid
			}
			if key == "from" {
				q.from = &at
			} else {
				q.to = &at
			}
		case "address":
			ip, err := netip.ParseAddr(value)
			if err != nil || !ip.Is4() {
				return q, fs.ErrInvalid
			}
			q.address = value
		case "protocol":
			if value != "tcp" && value != "udp" {
				return q, fs.ErrInvalid
			}
			q.protocol = value
		case "phase":
			if value != "complete" && value != "error" && value != "cancelled" {
				return q, fs.ErrInvalid
			}
			q.phase = value
		case "note":
			if !utf8.ValidString(value) || utf8.RuneCountInString(value) > 240 {
				return q, fs.ErrInvalid
			}
			q.note = strings.ToLower(value)
		default:
			return q, fs.ErrInvalid
		}
	}
	if q.from != nil && q.to != nil && !q.from.Before(*q.to) {
		return q, fs.ErrInvalid
	}
	return q, nil
}

// The client sends explicit instants bounding local dates. Half-open ranges
// keep midnight in one day only, even at a daylight-saving transition.
func (q historyQuery) matches(r recordRef) bool {
	protocol := r.protocol
	if protocol == "" {
		protocol = "tcp" // Original records predate the protocol field.
	}
	return (q.from == nil || !r.saved.Before(*q.from)) &&
		(q.to == nil || r.saved.Before(*q.to)) &&
		(q.address == "" || q.address == r.address) &&
		(q.protocol == "" || q.protocol == protocol) &&
		(q.phase == "" || q.phase == r.phase) &&
		(q.note == "" || strings.Contains(strings.ToLower(r.note), q.note))
}
