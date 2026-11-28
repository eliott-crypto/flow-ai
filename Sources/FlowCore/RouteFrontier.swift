/// The A* frontier orders candidates by estimated total travel time.
struct RouteFrontier {
    struct Entry {
        let node: Int
        let cost: Double
        let estimate: Double

        func precedes(_ other: Self) -> Bool {
            estimate == other.estimate ? node < other.node : estimate < other.estimate
        }
    }

    private var entries: [Entry] = []

    mutating func push(_ entry: Entry) {
        entries.append(entry)
        var i = entries.count - 1
        while i > 0 {
            let parent = (i - 1) / 2
            guard entries[i].precedes(entries[parent]) else { return }
            entries.swapAt(i, parent)
            i = parent
        }
    }

    mutating func pop() -> Entry? {
        guard let first = entries.first else { return nil }
        let last = entries.removeLast()
        if entries.isEmpty { return first }
        entries[0] = last
        var i = 0
        while i * 2 + 1 < entries.count {
            let left = i * 2 + 1
            let right = left + 1
            let child = right < entries.count && entries[right].precedes(entries[left]) ? right : left
            guard entries[child].precedes(entries[i]) else { break }
            entries.swapAt(i, child)
            i = child
        }
        return first
    }
}
