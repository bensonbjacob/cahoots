# Copied to Formula/cahoots.rb in bensonbjacob/homebrew-cahoots after each npm release.
# url and sha256 come from the published tarball: npm view @cahoots/cli dist.tarball
class Cahoots < Formula
  desc "Year-in-review cards from your Claude Code sessions and git history"
  homepage "https://github.com/bensonbjacob/cahoots"
  url "https://registry.npmjs.org/@cahoots/cli/-/cli-0.1.1.tgz"
  sha256 "a894cd81fa55f9a811dfbcf2c002586b45d837411b8ec81288941635c28777e8"
  license "PolyForm-Noncommercial-1.0.0"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  def caveats
    <<~EOS
      To look around first with invented data: cahoots sample
    EOS
  end

  test do
    ENV["CAHOOTS_HOME"] = testpath/"home"
    assert_match version.to_s, shell_output("#{bin}/cahoots --version")
  end
end
