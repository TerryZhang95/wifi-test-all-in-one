package network

import (
	"errors"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

type Peer struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Port    int    `json:"port"`
}

type announcement struct {
	Peer
	index int
}

// Each session owns its Bonjour connection. Close waits for callbacks to stop.
type session struct {
	mu      sync.Mutex
	conn    *connection
	watch   *time.Timer
	failure error
}

type Browser struct{ session }
type Publisher struct{ session }

func Browse() (*Browser, error) {
	c, err := open(0, Peer{})
	if err != nil {
		return nil, err
	}
	return &Browser{session{conn: c}}, nil
}

// Publish is scoped to the local interface and address selected by the user.
// A loopback listener is never advertised.
func Publish(address string, port int) (*Publisher, error) {
	addr, err := netip.ParseAddr(address)
	if err != nil || !addr.Is4() || !addr.IsGlobalUnicast() || port < 1024 || port > 65535 {
		return nil, errors.New("Choose a LAN address and a valid port to advertise.")
	}
	l := owner(addr, links())
	if l.index == 0 {
		return nil, errors.New("The selected network address is no longer available.")
	}
	c, err := open(uint32(l.index), Peer{Address: address, Port: port})
	if err != nil {
		return nil, err
	}
	p := &Publisher{session{conn: c}}
	// The advertised address belongs to a specific listener. Withdraw it on
	// a DHCP change even when the user has closed the dashboard.
	p.mu.Lock()
	p.watch = time.AfterFunc(2*time.Second, func() { p.checkBinding(addr, l.index, links()) })
	p.mu.Unlock()
	return p, nil
}

func (p *Publisher) checkBinding(addr netip.Addr, index int, local []link) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.conn == nil {
		return
	}
	if owner(addr, local).index != index {
		p.failure = errors.New("Network address changed. Restart the server to advertise it.")
		p.conn.close()
		p.conn = nil
		return
	}
	p.watch.Reset(2 * time.Second)
}

func (s *session) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.watch != nil {
		s.watch.Stop()
	}
	if s.conn != nil {
		s.conn.close()
		s.conn = nil
	}
}

// Err reports asynchronous failures, including local-network policy denial.
func (s *session) Err() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.conn == nil {
		return s.failure
	}
	return s.conn.err()
}

func (b *Browser) Peers() []Peer {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.conn == nil || b.conn.err() != nil {
		return []Peer{}
	}
	return visible(b.conn.peers(), links())
}

func visible(entries []announcement, local []link) []Peer {
	peers := []Peer{}
	seen := make(map[netip.AddrPort]bool)
	for _, a := range entries {
		addr, err := netip.ParseAddr(a.Address)
		if err != nil || !addr.Is4() || !addr.IsGlobalUnicast() || owner(addr, local).index != 0 ||
			a.Port < 1024 || a.Port > 65535 || !utf8.ValidString(a.Name) || strings.TrimSpace(a.Name) == "" ||
			strings.IndexFunc(a.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) >= 0 {
			continue
		}
		key := netip.AddrPortFrom(addr, uint16(a.Port))
		if seen[key] {
			continue
		}
		for _, l := range local {
			p := l.prefix.Masked()
			if a.index == l.index && p.Bits() > 0 && p.Contains(addr) &&
				(p.Bits() >= 31 || (p.Addr() != addr && p.Contains(addr.Next()))) {
				seen[key] = true
				peers = append(peers, a.Peer)
				break
			}
		}
	}
	slices.SortFunc(peers, func(a, b Peer) int { return strings.Compare(a.Name, b.Name) })
	return peers
}
